use std::path::{Path, PathBuf};
use std::time::Instant;

use serde::Serialize;

#[cfg(test)]
use std::fs;

use crate::commands::fs::FileFingerprint;
use crate::commands::ocr_cache::{
    accepted_backends, fast_file_fingerprint, list_cache_entries_sync, ValidationMode,
};
use crate::commands::path_guard::{
    normalize_path_for_comparison, normalize_path_string, resolve_existing_case_path,
    ExpectedPathKind,
};
use crate::commands::scan_policy::{
    case_walk_builder, should_include_entry, OCR_SOURCE_EXTENSIONS,
};

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OcrDirectoryStats {
    pub total_files: usize,
    pub incremental_files: usize,
    pub cached_files: usize,
    pub stale_cache_files: usize,
    pub duration_ms: u64,
}

#[derive(Debug)]
struct SourceFileMetadata {
    relative_path: String,
    fingerprint: FileFingerprint,
}

fn normalized_extension(path: &Path) -> String {
    path.extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

fn is_supported_source(path: &Path) -> bool {
    OCR_SOURCE_EXTENSIONS.contains(&normalized_extension(path).as_str())
}

fn resolve_scan_paths(case_path: &str, target_dir: &str) -> Result<(PathBuf, PathBuf), String> {
    resolve_existing_case_path(
        Path::new(case_path),
        Path::new(target_dir),
        ExpectedPathKind::Directory,
    )
}

fn collect_source_files(
    case_root: &Path,
    target_root: &Path,
) -> Result<Vec<SourceFileMetadata>, String> {
    let walker = case_walk_builder(target_root)
        .filter_entry(|entry| should_include_entry(entry.path()))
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

        let relative_path = entry
            .path()
            .strip_prefix(case_root)
            .map(normalize_path_string)
            .map_err(|error| format!("FILE_IO: 计算 OCR 文件相对路径失败：{}", error))?;
        let fingerprint = match fast_file_fingerprint(entry.path()) {
            Ok(fingerprint) => fingerprint,
            Err(_) => continue,
        };
        files.push(SourceFileMetadata {
            relative_path,
            fingerprint,
        });
    }

    files.sort_by(|left, right| left.relative_path.cmp(&right.relative_path));
    Ok(files)
}

fn cache_is_valid(case_root: &Path, source: &SourceFileMetadata, accepted: &[String]) -> bool {
    crate::commands::ocr_cache::cache_is_valid(
        case_root,
        &source.relative_path,
        &source.fingerprint,
        accepted,
        ValidationMode::Fast,
    )
}

fn count_stale_cache_files(case_root: &Path, target_root: &Path) -> usize {
    let target_relative = target_root.strip_prefix(case_root).unwrap_or(Path::new(""));
    let normalized_target = normalize_path_for_comparison(target_relative)
        .trim_matches('/')
        .to_string();

    list_cache_entries_sync(case_root)
        .unwrap_or_default()
        .into_iter()
        .filter(|entry| entry.absolute_cache_path.is_some())
        .filter(|entry| {
            let normalized_source =
                normalize_path_for_comparison(Path::new(&entry.relative_source_path));
            normalized_target.is_empty()
                || normalized_source == normalized_target
                || normalized_source.starts_with(&format!("{normalized_target}/"))
        })
        .filter(|entry| is_supported_source(Path::new(&entry.relative_source_path)))
        .filter(|entry| !case_root.join(&entry.relative_source_path).exists())
        .count()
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
    use crate::commands::fs::compute_file_fingerprint;
    use crate::commands::ocr_cache::{
        cache_body_path, cache_metadata_path, write_cache_text_sync, OCR_CACHE_EXTRACTOR_VERSION,
        OCR_CACHE_SCHEMA_VERSION,
    };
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
        let fingerprint = fast_file_fingerprint(path).expect("source facts");
        (fingerprint.size_bytes, fingerprint.modified_ns)
    }

    fn write_cache(
        case_root: &Path,
        source: &Path,
        body: Option<&str>,
        backends: &[&str],
        size_delta: u64,
    ) {
        let relative = normalize_path_string(source.strip_prefix(case_root).expect("relative"));
        let body_path = cache_body_path(case_root, &relative).expect("cache body path");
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
            cache_metadata_path(&body_path).expect("metadata path"),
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
    fn counts_native_cache_as_cached_without_ocr_backend_matching() {
        let (_directory, case_root, target) = seed_case();
        let source = target.join("contract.docx");
        fs::write(&source, b"native source contents").expect("source");
        let fingerprint = compute_file_fingerprint(&source).expect("source fingerprint");
        write_cache_text_sync(
            &case_root,
            &source,
            "native extracted contract text",
            &fingerprint,
            "native",
            None,
        )
        .expect("native cache");

        let stats = scan(&case_root, &target, &["glm:different-model"]);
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
