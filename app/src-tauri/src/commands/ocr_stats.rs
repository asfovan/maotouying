use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Instant, UNIX_EPOCH};

use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};

const OCR_CACHE_SCHEMA_VERSION: u32 = 3;
const LEGACY_OCR_CACHE_SCHEMA_VERSION: u32 = 2;
const OCR_CACHE_EXTRACTOR_VERSION: &str = "oxidize-pdf-4.1.0-maotouying-1";
const OCR_SUPPORTED_EXTENSIONS: &[&str] = &["pdf", "docx", "jpg", "jpeg", "png"];

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OcrDirectoryStats {
    pub total_files: usize,
    pub incremental_files: usize,
    pub cached_files: usize,
    pub stale_cache_files: usize,
    pub duration_ms: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CachedSourceFingerprint {
    size_bytes: u64,
    modified_ns: String,
    #[allow(dead_code)]
    sha256: String,
}

#[derive(Debug, Deserialize)]
struct OcrCacheExtractor {
    kind: String,
    version: String,
    model: Option<String>,
    backends: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OcrCacheMetadata {
    schema_version: u32,
    source_relative_path: String,
    source_fingerprint: CachedSourceFingerprint,
    extractor: OcrCacheExtractor,
}

#[derive(Debug)]
struct SourceFileMetadata {
    relative_path: String,
    size_bytes: u64,
    modified_ns: String,
}

fn normalize_path_string(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

fn normalized_extension(path: &Path) -> String {
    path.extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

fn is_supported_source(path: &Path) -> bool {
    OCR_SUPPORTED_EXTENSIONS.contains(&normalized_extension(path).as_str())
}

fn modified_ns(metadata: &fs::Metadata, path: &Path) -> Result<String, String> {
    metadata
        .modified()
        .map_err(|error| {
            format!(
                "FILE_IO: 读取文件修改时间失败 '{}': {}",
                path.display(),
                error
            )
        })?
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos().to_string())
        .map_err(|error| {
            format!(
                "FILE_IO: 解析文件修改时间失败 '{}': {}",
                path.display(),
                error
            )
        })
}

fn normalize_backends(backends: Option<Vec<String>>) -> Vec<String> {
    let mut normalized = backends
        .unwrap_or_default()
        .into_iter()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .collect::<Vec<_>>();
    normalized.sort();
    normalized.dedup();
    normalized
}

fn accepted_backends(ocr_backends: Option<Vec<String>>, ocr_model: Option<String>) -> Vec<String> {
    let normalized = normalize_backends(ocr_backends);
    if !normalized.is_empty() {
        return normalized;
    }

    ocr_model
        .map(|model| model.trim().to_string())
        .filter(|model| !model.is_empty())
        .map(|model| vec![format!("glm:{model}")])
        .unwrap_or_default()
}

fn stored_backends(extractor: &OcrCacheExtractor) -> Vec<String> {
    let explicit = normalize_backends(extractor.backends.clone());
    if !explicit.is_empty() {
        return explicit;
    }

    extractor
        .model
        .as_deref()
        .map(str::trim)
        .filter(|model| !model.is_empty())
        .map(|model| vec![format!("glm:{model}")])
        .unwrap_or_default()
}

fn extractor_is_compatible(extractor: &OcrCacheExtractor, accepted: &[String]) -> bool {
    if extractor.kind != "ocr" || accepted.is_empty() {
        return true;
    }

    let stored = stored_backends(extractor);
    !stored.is_empty() && stored.iter().all(|backend| accepted.contains(backend))
}

fn resolve_scan_paths(case_path: &str, target_dir: &str) -> Result<(PathBuf, PathBuf), String> {
    let case_root = fs::canonicalize(case_path)
        .map_err(|error| format!("FILE_IO: 案件路径无法访问 '{}': {}", case_path, error))?;
    if !case_root.is_dir() {
        return Err(format!("FILE_IO: 案件路径不是目录：{}", case_path));
    }

    let target_metadata = fs::symlink_metadata(target_dir)
        .map_err(|error| format!("FILE_IO: OCR 目标目录无法访问 '{}': {}", target_dir, error))?;
    if target_metadata.file_type().is_symlink() {
        return Err(format!(
            "PATH_OUT_OF_CASE: OCR 目标目录不能是符号链接：{}",
            target_dir
        ));
    }

    let target_root = fs::canonicalize(target_dir)
        .map_err(|error| format!("FILE_IO: OCR 目标目录无法访问 '{}': {}", target_dir, error))?;
    if !target_root.is_dir() {
        return Err(format!("FILE_IO: OCR 目标路径不是目录：{}", target_dir));
    }
    if !target_root.starts_with(&case_root) {
        return Err("PATH_OUT_OF_CASE: OCR 目标目录不在当前案件内".to_string());
    }

    Ok((case_root, target_root))
}

fn collect_source_files(
    case_root: &Path,
    target_root: &Path,
) -> Result<Vec<SourceFileMetadata>, String> {
    let walker = WalkBuilder::new(target_root)
        .hidden(true)
        .git_ignore(false)
        .git_exclude(false)
        .git_global(false)
        .follow_links(false)
        .build();
    let mut files = Vec::new();

    for entry in walker {
        let entry = match entry {
            Ok(entry) => entry,
            Err(_) => continue,
        };
        let file_type = match entry.file_type() {
            Some(file_type) => file_type,
            None => continue,
        };
        if !file_type.is_file() || file_type.is_symlink() || !is_supported_source(entry.path()) {
            continue;
        }

        let metadata = match entry.metadata() {
            Ok(metadata) => metadata,
            Err(_) => continue,
        };
        let relative_path = entry
            .path()
            .strip_prefix(case_root)
            .map(normalize_path_string)
            .map_err(|error| format!("FILE_IO: 计算 OCR 文件相对路径失败：{}", error))?;
        let modified_ns = match modified_ns(&metadata, entry.path()) {
            Ok(modified_ns) => modified_ns,
            Err(_) => continue,
        };
        files.push(SourceFileMetadata {
            relative_path,
            size_bytes: metadata.len(),
            modified_ns,
        });
    }

    files.sort_by(|left, right| left.relative_path.cmp(&right.relative_path));
    Ok(files)
}

fn cache_body_path(case_root: &Path, relative_source_path: &str) -> PathBuf {
    case_root
        .join(".zhenguo")
        .join("ocr")
        .join(format!("{relative_source_path}.txt"))
}

fn cache_is_valid(case_root: &Path, source: &SourceFileMetadata, accepted: &[String]) -> bool {
    let body_path = cache_body_path(case_root, &source.relative_path);
    let body_metadata = match fs::metadata(&body_path) {
        Ok(metadata) if metadata.is_file() && metadata.len() > 0 => metadata,
        _ => return false,
    };
    drop(body_metadata);

    let mut metadata_file_name = body_path.as_os_str().to_os_string();
    metadata_file_name.push(".meta.json");
    let metadata_path = PathBuf::from(metadata_file_name);
    let metadata: OcrCacheMetadata = match fs::read(&metadata_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
    {
        Some(metadata) => metadata,
        None => return false,
    };

    matches!(
        metadata.schema_version,
        LEGACY_OCR_CACHE_SCHEMA_VERSION | OCR_CACHE_SCHEMA_VERSION
    ) && metadata.source_relative_path.replace('\\', "/") == source.relative_path
        && metadata.extractor.version == OCR_CACHE_EXTRACTOR_VERSION
        && metadata.source_fingerprint.size_bytes == source.size_bytes
        && metadata.source_fingerprint.modified_ns == source.modified_ns
        && extractor_is_compatible(&metadata.extractor, accepted)
}

fn count_stale_cache_files(case_root: &Path, target_root: &Path) -> usize {
    let cache_root = case_root.join(".zhenguo").join("ocr");
    if !cache_root.is_dir() {
        return 0;
    }

    let target_relative = target_root.strip_prefix(case_root).unwrap_or(Path::new(""));
    let walker = WalkBuilder::new(&cache_root)
        .hidden(false)
        .git_ignore(false)
        .git_exclude(false)
        .git_global(false)
        .follow_links(false)
        .build();
    let mut stale = 0;

    for entry in walker {
        let entry = match entry {
            Ok(entry) => entry,
            Err(_) => continue,
        };
        let file_type = match entry.file_type() {
            Some(file_type) => file_type,
            None => continue,
        };
        if !file_type.is_file() || file_type.is_symlink() {
            continue;
        }

        let relative_cache = match entry.path().strip_prefix(&cache_root) {
            Ok(relative) => relative,
            Err(_) => continue,
        };
        let relative_cache_string = normalize_path_string(relative_cache);
        let Some(relative_source_string) = relative_cache_string.strip_suffix(".txt") else {
            continue;
        };
        let relative_source = PathBuf::from(relative_source_string);
        if !relative_source.starts_with(target_relative) || !is_supported_source(&relative_source) {
            continue;
        }

        let source_path = case_root.join(&relative_source);
        if !source_path.exists() {
            stale += 1;
        }
    }

    stale
}

fn scan_ocr_directory_stats_sync(
    case_path: String,
    target_dir: String,
    ocr_backends: Option<Vec<String>>,
    ocr_model: Option<String>,
) -> Result<OcrDirectoryStats, String> {
    let started_at = Instant::now();
    let (case_root, target_root) = resolve_scan_paths(&case_path, &target_dir)?;
    let accepted = accepted_backends(ocr_backends, ocr_model);
    let source_files = collect_source_files(&case_root, &target_root)?;

    let cached_files = source_files
        .iter()
        .filter(|source| cache_is_valid(&case_root, source, &accepted))
        .count();
    let total_files = source_files.len();

    Ok(OcrDirectoryStats {
        total_files,
        incremental_files: total_files.saturating_sub(cached_files),
        cached_files,
        stale_cache_files: count_stale_cache_files(&case_root, &target_root),
        duration_ms: started_at.elapsed().as_millis() as u64,
    })
}

#[tauri::command]
pub async fn scan_ocr_directory_stats(
    case_path: String,
    target_dir: String,
    ocr_backends: Option<Vec<String>>,
    ocr_model: Option<String>,
) -> Result<OcrDirectoryStats, String> {
    tauri::async_runtime::spawn_blocking(move || {
        scan_ocr_directory_stats_sync(case_path, target_dir, ocr_backends, ocr_model)
    })
    .await
    .map_err(|error| format!("FILE_IO: OCR 目录统计线程失败：{}", error))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::tempdir;

    fn seed_case() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let directory = tempdir().expect("temp dir");
        let case_root = directory.path().join("case");
        let target = case_root.join("materials");
        fs::create_dir_all(case_root.join(".zhenguo/ocr")).expect("cache root");
        fs::create_dir_all(&target).expect("target root");
        (directory, case_root, target)
    }

    fn source_facts(path: &Path) -> (u64, String) {
        let metadata = fs::metadata(path).expect("source metadata");
        (
            metadata.len(),
            modified_ns(&metadata, path).expect("modified ns"),
        )
    }

    fn write_cache(
        case_root: &Path,
        source: &Path,
        body: Option<&str>,
        backends: &[&str],
        size_delta: u64,
    ) {
        let relative = normalize_path_string(source.strip_prefix(case_root).expect("relative"));
        let body_path = cache_body_path(case_root, &relative);
        fs::create_dir_all(body_path.parent().expect("cache parent")).expect("create cache parent");
        if let Some(body) = body {
            fs::write(&body_path, body).expect("cache body");
        }
        let (size_bytes, modified_ns) = source_facts(source);
        let metadata = json!({
            "schemaVersion": OCR_CACHE_SCHEMA_VERSION,
            "sourceRelativePath": relative,
            "sourceFingerprint": {
                "sizeBytes": size_bytes + size_delta,
                "modifiedNs": modified_ns,
                "sha256": "intentionally-not-the-source-sha256"
            },
            "extractor": {
                "kind": "ocr",
                "version": OCR_CACHE_EXTRACTOR_VERSION,
                "backends": backends
            },
            "createdAt": "2026-07-21T00:00:00Z"
        });
        fs::write(
            format!("{}.meta.json", body_path.to_string_lossy()),
            serde_json::to_vec(&metadata).expect("metadata json"),
        )
        .expect("cache metadata");
    }

    fn scan(case_root: &Path, target: &Path, backends: &[&str]) -> OcrDirectoryStats {
        scan_ocr_directory_stats_sync(
            case_root.to_string_lossy().to_string(),
            target.to_string_lossy().to_string(),
            Some(backends.iter().map(|value| (*value).to_string()).collect()),
            None,
        )
        .expect("scan stats")
    }

    #[test]
    fn scans_nested_supported_files_and_skips_hidden_or_unsupported_files() {
        let (_directory, case_root, target) = seed_case();
        fs::create_dir_all(target.join("nested")).expect("nested");
        fs::create_dir_all(target.join(".hidden")).expect("hidden");
        fs::write(target.join("a.pdf"), b"pdf").expect("pdf");
        fs::write(target.join("nested/b.DOCX"), b"docx").expect("docx");
        fs::write(target.join("nested/sheet.xlsx"), b"xlsx").expect("xlsx");
        fs::write(target.join(".hidden/secret.png"), b"png").expect("hidden png");

        let stats = scan(&case_root, &target, &["glm:glm-ocr"]);
        assert_eq!(stats.total_files, 2);
        assert_eq!(stats.incremental_files, 2);
        assert_eq!(stats.cached_files, 0);
    }

    #[cfg(unix)]
    #[test]
    fn does_not_follow_symbolic_links() {
        use std::os::unix::fs::symlink;

        let (_directory, case_root, target) = seed_case();
        let outside = case_root.parent().expect("parent").join("outside.pdf");
        fs::write(&outside, b"outside").expect("outside");
        symlink(&outside, target.join("linked.pdf")).expect("symlink");

        let stats = scan(&case_root, &target, &["glm:glm-ocr"]);
        assert_eq!(stats.total_files, 0);
    }

    #[test]
    fn accepts_cache_by_metadata_without_recomputing_body_sha256() {
        let (_directory, case_root, target) = seed_case();
        let source = target.join("contract.pdf");
        fs::write(&source, b"source contents").expect("source");
        write_cache(
            &case_root,
            &source,
            Some("cached OCR text"),
            &["glm:glm-ocr"],
            0,
        );

        let stats = scan(&case_root, &target, &["glm:glm-ocr"]);
        assert_eq!(stats.cached_files, 1);
        assert_eq!(stats.incremental_files, 0);
    }

    #[test]
    fn rejects_stale_incompatible_or_bodyless_cache_entries() {
        let (_directory, case_root, target) = seed_case();
        let stale = target.join("stale.pdf");
        let incompatible = target.join("backend.jpg");
        let bodyless = target.join("bodyless.png");
        fs::write(&stale, b"stale").expect("stale source");
        fs::write(&incompatible, b"image").expect("backend source");
        fs::write(&bodyless, b"image").expect("bodyless source");
        write_cache(&case_root, &stale, Some("text"), &["glm:glm-ocr"], 1);
        write_cache(
            &case_root,
            &incompatible,
            Some("text"),
            &["baidu:document_parse"],
            0,
        );
        write_cache(&case_root, &bodyless, None, &["glm:glm-ocr"], 0);

        let stats = scan(&case_root, &target, &["glm:glm-ocr"]);
        assert_eq!(stats.total_files, 3);
        assert_eq!(stats.cached_files, 0);
        assert_eq!(stats.incremental_files, 3);
    }

    #[test]
    fn counts_cache_bodies_whose_source_file_no_longer_exists() {
        let (_directory, case_root, target) = seed_case();
        let stale_body = case_root.join(".zhenguo/ocr/materials/deleted.pdf.txt");
        fs::create_dir_all(stale_body.parent().expect("cache parent")).expect("cache parent");
        fs::write(&stale_body, b"orphaned cache").expect("stale cache");

        let stats = scan(&case_root, &target, &["glm:glm-ocr"]);
        assert_eq!(stats.stale_cache_files, 1);
    }
}
