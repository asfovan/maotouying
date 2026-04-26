use std::fs;
use std::path::{Path, PathBuf};

use grep_regex::RegexMatcherBuilder;
use grep_searcher::{sinks::UTF8, SearcherBuilder};
use ignore::WalkBuilder;
use regex::RegexBuilder;
use serde::Serialize;

use crate::commands::fs::preprocess_file;

const MAX_SCANNED_FILES: usize = 200;
const SKIP_DIRS: &[&str] = &[".git", "node_modules", "target", "dist", ".cache"];
const PREPROCESS_EXTS: &[&str] = &["pdf", "docx", "xlsx", "doc"];
const TEXT_EXTS: &[&str] = &[
    "txt", "md", "markdown", "json", "yaml", "yml", "toml", "csv", "tsv", "log",
    "html", "htm", "xml", "css", "scss", "less", "js", "jsx", "ts", "tsx", "mjs",
    "cjs", "rs", "py", "java", "go", "rb", "php", "sh", "bash", "zsh", "ps1",
    "sql", "vue", "svelte",
];
const BINARY_EXTS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "tiff", "tif", "avif", "heic",
    "heif", "svg", "mp4", "webm", "mov", "avi", "mkv", "flv", "wmv", "m4v", "mp3",
    "wav", "ogg", "flac", "aac", "m4a", "wma", "zip", "rar", "7z", "tar", "gz",
    "exe", "dll", "bin",
];

#[derive(Debug, Serialize)]
pub struct SearchMatch {
    pub file: String,
    pub line: usize,
    pub text: String,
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

#[tauri::command]
pub fn search_in_directory(
    path: String,
    query: String,
    case_sensitive: Option<bool>,
    max_results: Option<usize>,
    case_path: Option<String>,
) -> Result<SearchResult, String> {
    let root = Path::new(&path);
    if !root.exists() {
        return Err(format!("Path does not exist: '{}'", path));
    }
    if !root.is_dir() {
        return Err(format!("Path is not a directory: '{}'", path));
    }
    if query.trim().is_empty() {
        return Err("Search query cannot be empty".to_string());
    }

    let case_sensitive = case_sensitive.unwrap_or(false);
    let max_results = max_results.unwrap_or(50).clamp(1, 200);
    let regex = RegexBuilder::new(&query)
        .case_insensitive(!case_sensitive)
        .build()
        .map_err(|err| format!("Invalid search query: {}", err))?;

    let mut result = SearchResult {
        matches: Vec::new(),
        truncated: false,
        total: 0,
        scanned_files: 0,
        skipped_files: Vec::new(),
    };

    let walker = WalkBuilder::new(root)
        .hidden(true)
        .follow_links(false)
        .git_ignore(true)
        .git_exclude(true)
        .git_global(true)
        .filter_entry(|entry| {
            if !entry.file_type().map(|file_type| file_type.is_dir()).unwrap_or(false) {
                return true;
            }

            let file_name = entry
                .path()
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("");

            !SKIP_DIRS.contains(&file_name)
        })
        .build();
    let case_root = case_path.as_ref().map(PathBuf::from);

    for entry in walker {
        let entry = match entry {
            Ok(entry) => entry,
            Err(_) => continue,
        };

        let entry_path = entry.path();
        if !entry.file_type().map(|file_type| file_type.is_file()).unwrap_or(false) {
            continue;
        }

        result.scanned_files += 1;
        if result.scanned_files > MAX_SCANNED_FILES {
            result.truncated = true;
            break;
        }

        let ext = extension(entry_path);
        let file_path = entry_path.to_string_lossy().to_string();

        if PREPROCESS_EXTS.contains(&ext.as_str()) {
            search_preprocessed_file(&file_path, case_root.as_deref(), &regex, max_results, &mut result)?;
        } else if BINARY_EXTS.contains(&ext.as_str()) {
            result.skipped_files.push(SkippedFile {
                path: file_path,
                reason: "unsupported_type".to_string(),
            });
        } else if TEXT_EXTS.contains(&ext.as_str()) || is_probably_text_file(entry_path) {
            search_text_file(
                entry_path,
                &query,
                case_sensitive,
                max_results,
                &mut result,
            )?;
        } else {
            result.skipped_files.push(SkippedFile {
                path: file_path,
                reason: "unsupported_type".to_string(),
            });
        }

        if result.total >= max_results {
            result.truncated = true;
            break;
        }
    }

    Ok(result)
}

fn relative_to_case(case_root: &Path, file_path: &Path) -> Option<String> {
    file_path
        .strip_prefix(case_root)
        .ok()
        .map(|rel| rel.to_string_lossy().replace('\\', "/"))
}

fn read_global_ocr_cache(case_root: &Path, relative_path: &str) -> Option<String> {
    let cache_path = case_root
        .join(".zhenguo")
        .join("ocr")
        .join(format!("{}.txt", relative_path));
    match std::fs::read_to_string(&cache_path) {
        Ok(text) if !text.trim().is_empty() => Some(text),
        _ => None,
    }
}

fn search_text_file(
    path: &Path,
    query: &str,
    case_sensitive: bool,
    max_results: usize,
    result: &mut SearchResult,
) -> Result<(), String> {
    let matcher = RegexMatcherBuilder::new()
        .case_insensitive(!case_sensitive)
        .build(query)
        .map_err(|err| format!("Invalid search query: {}", err))?;
    let mut searcher = SearcherBuilder::new()
        .line_number(true)
        .binary_detection(grep_searcher::BinaryDetection::quit(b'\x00'))
        .build();
    let file_path = path.to_string_lossy().to_string();

    searcher
        .search_path(
            &matcher,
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
                });
                Ok(true)
            }),
        )
        .map_err(|err| format!("Failed to search '{}': {}", file_path, err))?;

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
        relative_to_case(root, Path::new(path))
            .and_then(|relative_path| read_global_ocr_cache(root, &relative_path))
            .unwrap_or_else(|| preprocess_file(path.to_string()).unwrap_or_default())
    } else {
        preprocess_file(path.to_string())?
    };

    for (index, line) in text.lines().enumerate() {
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
        });
    }

    Ok(())
}

fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_lowercase()
}

fn is_probably_text_file(path: &Path) -> bool {
    let Ok(bytes) = fs::read(path) else {
        return false;
    };

    !bytes.iter().take(1024).any(|byte| *byte == 0)
}
