use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use grep_regex::{RegexMatcher, RegexMatcherBuilder};
use grep_searcher::{sinks::UTF8, SearcherBuilder};
use regex::RegexBuilder;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::commands::cancel_state::CancelState;
use crate::commands::fs::{
    preprocess_file_unchecked, resolve_authorized_path, AuthorizedCaseRoots, AuthorizedPathAccess,
};
use crate::commands::ocr_cache::{read_cache_text, ValidationMode};
use crate::commands::scan_policy::{case_walk_builder, should_include_entry};

const MAX_SCANNED_FILES: usize = 200;
const PREPROCESS_EXTS: &[&str] = &["pdf", "docx", "pptx", "xlsx", "xls", "odt", "ods", "odp"];
const TEXT_EXTS: &[&str] = &[
    "txt", "md", "markdown", "json", "yaml", "yml", "toml", "csv", "tsv", "log", "html", "htm",
    "xml", "css", "scss", "less", "js", "jsx", "ts", "tsx", "mjs", "cjs", "rs", "py", "java", "go",
    "rb", "php", "sh", "bash", "zsh", "ps1", "sql", "vue", "svelte",
];
const BINARY_EXTS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "tiff", "tif", "avif", "heic", "heif",
    "svg", "mp4", "webm", "mov", "avi", "mkv", "flv", "wmv", "m4v", "mp3", "wav", "ogg", "flac",
    "aac", "m4a", "wma", "zip", "rar", "7z", "tar", "gz", "exe", "dll", "bin",
];

#[derive(Debug, Serialize)]
pub struct SearchMatch {
    pub file: String,
    pub line: usize,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page: Option<u32>,
}

#[derive(Debug, Serialize)]
pub struct SkippedFile {
    pub path: String,
    pub reason: String,
}

#[derive(Debug, Serialize)]
pub struct SearchResult {
    pub matches: Vec<SearchMatch>,
    pub truncated: bool,
    pub total: usize,
    pub scanned_files: usize,
    pub skipped_files: Vec<SkippedFile>,
}

#[derive(Default)]
pub struct SearchCancelState(CancelState);

impl std::ops::Deref for SearchCancelState {
    type Target = CancelState;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchProgressPayload {
    request_id: String,
    message: String,
    scanned_files: usize,
    current_file: Option<String>,
}

struct SearchDirectoryInput {
    path: String,
    query: String,
    case_sensitive: Option<bool>,
    max_results: Option<usize>,
    case_path: Option<String>,
    request_id: Option<String>,
}

#[tauri::command]
pub fn cancel_search_request(
    state: State<'_, SearchCancelState>,
    request_id: String,
) -> Result<(), String> {
    state.cancel(&request_id);
    Ok(())
}

#[tauri::command]
pub async fn search_in_directory(
    app: AppHandle,
    path: String,
    query: String,
    case_sensitive: Option<bool>,
    max_results: Option<usize>,
    case_path: Option<String>,
    request_id: Option<String>,
) -> Result<SearchResult, String> {
    let authorized_roots = app.state::<AuthorizedCaseRoots>();
    let path = resolve_authorized_path(
        &authorized_roots,
        Path::new(&path),
        AuthorizedPathAccess::Read,
    )?
    .to_string_lossy()
    .into_owned();
    let app_for_worker = app.clone();
    let request_id_for_worker = request_id.clone();
    let input = SearchDirectoryInput {
        path,
        query,
        case_sensitive,
        max_results,
        case_path,
        request_id: request_id_for_worker,
    };
    let result = tauri::async_runtime::spawn_blocking(move || {
        let cancel_state = app_for_worker.state::<SearchCancelState>();
        search_in_directory_impl(&app_for_worker, &cancel_state, input)
    })
    .await
    .map_err(|error| format!("FILE_IO: 目录搜索线程失败：{}", error))?;

    if let Some(request_id) = request_id.as_deref() {
        app.state::<SearchCancelState>().clear(request_id);
    }

    result
}

fn search_in_directory_impl(
    app: &AppHandle,
    cancel_state: &SearchCancelState,
    input: SearchDirectoryInput,
) -> Result<SearchResult, String> {
    let SearchDirectoryInput {
        path,
        query,
        case_sensitive,
        max_results,
        case_path,
        request_id,
    } = input;
    let root = Path::new(&path);
    if !root.exists() {
        return Err(format!("FILE_NOT_FOUND: Path does not exist: '{}'", path));
    }
    if !root.is_dir() {
        return Err(format!("FILE_IO: Path is not a directory: '{}'", path));
    }
    if query.trim().is_empty() {
        return Err("MISSING_CONFIG: Search query cannot be empty".to_string());
    }

    let case_sensitive = case_sensitive.unwrap_or(false);
    let max_results = max_results.unwrap_or(50).clamp(1, 200);
    check_search_cancelled(cancel_state, &request_id)?;
    let patterns = build_search_patterns(&query, case_sensitive)?;

    let mut result = SearchResult {
        matches: Vec::new(),
        truncated: false,
        total: 0,
        scanned_files: 0,
        skipped_files: Vec::new(),
    };

    emit_search_progress(
        app,
        &request_id,
        format!("正在搜索目录：{}", display_path_name(root)),
        result.scanned_files,
        None,
    );

    let walker = case_walk_builder(root)
        .filter_entry(|entry| should_include_entry(entry.path()))
        .build();
    let case_root = case_path.as_ref().map(PathBuf::from);

    for entry in walker {
        check_search_cancelled(cancel_state, &request_id)?;
        let entry = match entry {
            Ok(entry) => entry,
            Err(_) => continue,
        };

        let entry_path = entry.path();
        if !entry
            .file_type()
            .map(|file_type| file_type.is_file())
            .unwrap_or(false)
        {
            continue;
        }

        result.scanned_files += 1;
        if result.scanned_files > MAX_SCANNED_FILES {
            result.truncated = true;
            break;
        }

        let ext = extension(entry_path);
        let file_path = entry_path.to_string_lossy().to_string();
        emit_search_progress(
            app,
            &request_id,
            format!(
                "正在扫描第 {} 个文件：{}",
                result.scanned_files,
                display_path_name(entry_path),
            ),
            result.scanned_files,
            Some(file_path.clone()),
        );

        if PREPROCESS_EXTS.contains(&ext.as_str()) {
            emit_search_progress(
                app,
                &request_id,
                format!("正在解析可检索文档：{}", display_path_name(entry_path)),
                result.scanned_files,
                Some(file_path.clone()),
            );
            search_preprocessed_file(
                &file_path,
                case_root.as_deref(),
                &patterns.regex,
                max_results,
                &mut result,
            )?;
        } else if BINARY_EXTS.contains(&ext.as_str()) {
            result.skipped_files.push(SkippedFile {
                path: file_path,
                reason: "unsupported_type".to_string(),
            });
        } else if TEXT_EXTS.contains(&ext.as_str()) || is_probably_text_file(entry_path) {
            if let Err(error) =
                search_text_file(entry_path, &patterns.matcher, max_results, &mut result)
            {
                result.skipped_files.push(SkippedFile {
                    path: file_path,
                    reason: format!("search_failed: {}", error),
                });
            }
        } else {
            result.skipped_files.push(SkippedFile {
                path: file_path,
                reason: "unsupported_type".to_string(),
            });
        }

        check_search_cancelled(cancel_state, &request_id)?;
        if result.total >= max_results {
            result.truncated = true;
            break;
        }
    }

    Ok(result)
}

struct SearchPatterns {
    regex: regex::Regex,
    matcher: RegexMatcher,
}

fn build_search_patterns(query: &str, case_sensitive: bool) -> Result<SearchPatterns, String> {
    match try_build_search_patterns(query, case_sensitive) {
        Ok(patterns) => Ok(patterns),
        Err(primary_error) => {
            let literal_query = regex::escape(query);
            try_build_search_patterns(&literal_query, case_sensitive).map_err(|fallback_error| {
                format!(
                    "MISSING_CONFIG: Invalid search query: {}; literal fallback also failed: {}",
                    primary_error, fallback_error
                )
            })
        }
    }
}

fn try_build_search_patterns(query: &str, case_sensitive: bool) -> Result<SearchPatterns, String> {
    let regex = RegexBuilder::new(query)
        .case_insensitive(!case_sensitive)
        .build()
        .map_err(|err| err.to_string())?;
    let matcher = RegexMatcherBuilder::new()
        .case_insensitive(!case_sensitive)
        .build(query)
        .map_err(|err| err.to_string())?;

    Ok(SearchPatterns { regex, matcher })
}

fn check_search_cancelled(
    cancel_state: &SearchCancelState,
    request_id: &Option<String>,
) -> Result<(), String> {
    if request_id
        .as_deref()
        .map(|request_id| cancel_state.is_cancelled(request_id))
        .unwrap_or(false)
    {
        return Err("ABORTED: aborted".to_string());
    }

    Ok(())
}

fn emit_search_progress(
    app: &AppHandle,
    request_id: &Option<String>,
    message: String,
    scanned_files: usize,
    current_file: Option<String>,
) {
    let Some(request_id) = request_id.as_ref() else {
        return;
    };

    let _ = app.emit(
        "search-directory-progress",
        SearchProgressPayload {
            request_id: request_id.clone(),
            message,
            scanned_files,
            current_file,
        },
    );
}

fn display_path_name(path: &Path) -> String {
    path.file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| path.to_string_lossy().to_string())
}

fn relative_to_case(case_root: &Path, file_path: &Path) -> Option<String> {
    file_path
        .strip_prefix(case_root)
        .ok()
        .map(|rel| rel.to_string_lossy().replace('\\', "/"))
}

fn read_global_ocr_cache(case_root: &Path, relative_path: &str) -> Option<String> {
    read_cache_text(
        case_root,
        &case_root.join(relative_path),
        relative_path,
        &[],
        ValidationMode::Fast,
    )
}

fn search_text_file(
    path: &Path,
    matcher: &RegexMatcher,
    max_results: usize,
    result: &mut SearchResult,
) -> Result<(), String> {
    let mut searcher = SearcherBuilder::new()
        .line_number(true)
        .binary_detection(grep_searcher::BinaryDetection::quit(b'\x00'))
        .build();
    let file_path = path.to_string_lossy().to_string();

    searcher
        .search_path(
            matcher,
            path,
            UTF8(|line_number, line| {
                if result.total >= max_results {
                    result.truncated = true;
                    return Ok(false);
                }

                result.total += 1;
                result.matches.push(SearchMatch {
                    file: file_path.clone(),
                    line: line_number as usize,
                    text: line.trim().to_string(),
                    page: None,
                });
                Ok(true)
            }),
        )
        .map_err(|err| format!("FILE_IO: Failed to search '{}': {}", file_path, err))?;

    Ok(())
}

fn search_preprocessed_file(
    path: &str,
    case_root: Option<&Path>,
    regex: &regex::Regex,
    max_results: usize,
    result: &mut SearchResult,
) -> Result<(), String> {
    let text = if let Some(root) = case_root {
        match relative_to_case(root, Path::new(path))
            .and_then(|relative_path| read_global_ocr_cache(root, &relative_path))
        {
            Some(text) => text,
            None => {
                let checkpoint = if extension(Path::new(path)) == "pdf" {
                    crate::commands::pdf_processing::read_pdf_checkpoint_markdown(
                        root,
                        Path::new(path),
                    )
                    .ok()
                    .flatten()
                } else {
                    None
                };
                match checkpoint {
                    Some(checkpoint) => {
                        if checkpoint.processed_pages < checkpoint.page_count as usize {
                            result.skipped_files.push(SkippedFile {
                                path: path.to_string(),
                                reason: format!(
                                    "partial_pdf_checkpoint: 仅搜索已处理的 {}/{} 页",
                                    checkpoint.processed_pages, checkpoint.page_count
                                ),
                            });
                        }
                        checkpoint.markdown
                    }
                    None => match preprocess_file_unchecked(path.to_string()) {
                        Ok(text) => text,
                        Err(error) => {
                            result.skipped_files.push(SkippedFile {
                                path: path.to_string(),
                                reason: format!("preprocess_failed: {}", error),
                            });
                            return Ok(());
                        }
                    },
                }
            }
        }
    } else {
        match preprocess_file_unchecked(path.to_string()) {
            Ok(text) => text,
            Err(error) => {
                result.skipped_files.push(SkippedFile {
                    path: path.to_string(),
                    reason: format!("preprocess_failed: {}", error),
                });
                return Ok(());
            }
        }
    };

    let is_pdf = extension(Path::new(path)) == "pdf";
    let mut current_page = None;
    for (index, line) in text.lines().enumerate() {
        if is_pdf {
            if let Some(page) = parse_pdf_page_heading(line) {
                current_page = Some(page);
                continue;
            }
        }
        if !regex.is_match(line) {
            continue;
        }

        if result.total >= max_results {
            result.truncated = true;
            break;
        }

        result.total += 1;
        result.matches.push(SearchMatch {
            file: path.to_string(),
            line: index + 1,
            text: line.trim().to_string(),
            page: current_page,
        });
    }

    Ok(())
}

fn parse_pdf_page_heading(line: &str) -> Option<u32> {
    line.trim()
        .strip_prefix("## 第")?
        .strip_suffix('页')?
        .trim()
        .parse::<u32>()
        .ok()
}

fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_lowercase()
}

fn is_probably_text_file(path: &Path) -> bool {
    let Ok(mut file) = fs::File::open(path) else {
        return false;
    };
    let mut bytes = [0_u8; 1024];
    let Ok(read) = file.read(&mut bytes) else {
        return false;
    };

    !bytes[..read].contains(&0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::fs::compute_file_fingerprint;
    use crate::commands::ocr_cache::write_cache_text_sync;
    use lopdf::content::{Content, Operation};
    use lopdf::{dictionary, Document, Object, Stream};
    use tempfile::tempdir;

    fn write_text_pdf(path: &Path, text: &str) {
        let mut document = Document::with_version("1.5");
        let pages_id = document.new_object_id();
        let font_id = document.add_object(dictionary! {
            "Type" => "Font",
            "Subtype" => "Type1",
            "BaseFont" => "Helvetica",
        });
        let content = Content {
            operations: vec![
                Operation::new("BT", vec![]),
                Operation::new("Tf", vec!["F1".into(), 12.into()]),
                Operation::new("Td", vec![50.into(), 750.into()]),
                Operation::new("Tj", vec![Object::string_literal(text)]),
                Operation::new("ET", vec![]),
            ],
        }
        .encode()
        .expect("PDF content");
        let content_id = document.add_object(Stream::new(dictionary! {}, content));
        let page_id = document.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "Contents" => content_id,
            "Resources" => dictionary! {
                "Font" => dictionary! { "F1" => font_id },
            },
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
        });
        document.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => vec![page_id.into()],
                "Count" => 1,
            }),
        );
        let catalog_id = document.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => pages_id,
        });
        document.trailer.set("Root", catalog_id);
        document.save(path).expect("text PDF");
    }

    #[test]
    fn search_patterns_keep_valid_regex_queries() {
        let patterns =
            build_search_patterns("付款|转账", false).expect("valid regex should compile");

        assert!(patterns.regex.is_match("银行转账记录"));
        assert!(patterns.regex.is_match("付款凭证"));
        assert!(!patterns.regex.is_match("聊天记录"));
    }

    #[test]
    fn search_patterns_fall_back_to_literal_for_invalid_regex_queries() {
        let patterns =
            build_search_patterns("合同（2024[", false).expect("literal fallback should compile");

        assert!(patterns.regex.is_match("合同（2024[扫描件"));
        assert!(!patterns.regex.is_match("合同（2024扫描件"));
    }

    #[test]
    fn parses_page_numbers_from_pdf_markdown_headings() {
        assert_eq!(parse_pdf_page_heading("## 第 809 页"), Some(809));
        assert_eq!(parse_pdf_page_heading("正文第 809 页"), None);
    }

    #[test]
    fn stale_native_cache_fingerprint_falls_back_to_current_source_text() {
        let case = tempdir().expect("case");
        let source = case.path().join("materials/contract.pdf");
        fs::create_dir_all(source.parent().expect("materials")).expect("materials");
        write_text_pdf(&source, "OLD SOURCE");
        let fingerprint = compute_file_fingerprint(&source).expect("fingerprint");
        write_cache_text_sync(
            case.path(),
            &source,
            "STALE_CACHE_ONLY_TERM",
            &fingerprint,
            "native",
            None,
        )
        .expect("native cache");
        write_text_pdf(
            &source,
            "FALLBACK_SEARCH_TERM CURRENT SOURCE WITH A DIFFERENT SIZE",
        );

        let patterns = build_search_patterns("FALLBACK_SEARCH_TERM", false).expect("patterns");
        let mut result = SearchResult {
            matches: Vec::new(),
            truncated: false,
            total: 0,
            scanned_files: 0,
            skipped_files: Vec::new(),
        };
        search_preprocessed_file(
            &source.to_string_lossy(),
            Some(case.path()),
            &patterns.regex,
            10,
            &mut result,
        )
        .expect("search fallback");

        assert_eq!(result.total, 1);
        assert!(result.skipped_files.is_empty());
        assert!(result.matches[0].text.contains("FALLBACK_SEARCH_TERM"));
    }
}
