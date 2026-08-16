use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};

use crate::commands::fs::{atomic_write_bytes, compute_file_fingerprint, FileFingerprint};
use crate::commands::path_guard::{
    normalize_path_for_comparison, normalize_path_string, relative_case_path,
    resolve_existing_case_path, ExpectedPathKind,
};

pub const OCR_CACHE_SCHEMA_VERSION: u32 = 3;
pub const LEGACY_OCR_CACHE_SCHEMA_VERSION: u32 = 2;
pub const OCR_CACHE_EXTRACTOR_VERSION: &str = "oxidize-pdf-4.1.0-maotouying-2";
const LEGACY_OCR_CACHE_EXTRACTOR_VERSION: &str = "oxidize-pdf-4.1.0-maotouying-1";
pub const NATIVE_CACHE_EXTRACTOR_VERSION: &str = "oxidize-pdf-4.1.0-maotouying-2";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ValidationMode {
    Fast,
    Strict,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrCacheExtractor {
    pub kind: String,
    pub version: String,
    pub model: Option<String>,
    pub backends: Option<Vec<String>>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrCacheMetadata {
    pub schema_version: u32,
    pub source_relative_path: String,
    pub source_fingerprint: FileFingerprint,
    pub extractor: OcrCacheExtractor,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrCacheFilterFile {
    pub absolute_path: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrCacheEntry {
    pub absolute_cache_path: Option<String>,
    pub absolute_metadata_path: Option<String>,
    pub relative_source_path: String,
    pub absolute_source_path: String,
}

fn normalize_contract_path(path: &str) -> String {
    normalize_path_for_comparison(Path::new(path))
        .trim_start_matches('/')
        .to_string()
}

fn ensure_safe_relative_path(relative_source_path: &str) -> Result<PathBuf, String> {
    let normalized = relative_source_path.replace('\\', "/");
    let relative = PathBuf::from(&normalized);
    if normalized.trim().is_empty()
        || relative.is_absolute()
        || relative.components().any(|component| {
            matches!(
                component,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        })
        || relative
            .components()
            .next()
            .is_some_and(|component| component.as_os_str() == ".zhenguo")
    {
        return Err(format!(
            "PATH_OUT_OF_CASE: OCR 缓存相对路径无效：'{}'",
            relative_source_path
        ));
    }
    Ok(relative)
}

pub fn cache_body_path(case_root: &Path, relative_source_path: &str) -> Result<PathBuf, String> {
    let relative = ensure_safe_relative_path(relative_source_path)?;
    let mut body = case_root.join(".zhenguo").join("ocr").join(relative);
    let file_name = body.file_name().ok_or_else(|| {
        format!(
            "FILE_IO: OCR 缓存路径缺少文件名：'{}'",
            relative_source_path
        )
    })?;
    let mut cache_name = file_name.to_os_string();
    cache_name.push(".txt");
    body.set_file_name(cache_name);
    Ok(body)
}

pub fn cache_metadata_path(body_path: &Path) -> Result<PathBuf, String> {
    let file_name = body_path.file_name().ok_or_else(|| {
        format!(
            "FILE_IO: OCR 缓存正文路径缺少文件名：'{}'",
            body_path.display()
        )
    })?;
    let mut metadata_name = file_name.to_os_string();
    metadata_name.push(".meta.json");
    Ok(body_path.with_file_name(metadata_name))
}

pub fn resolve_case_source(
    case_path: &Path,
    source_path: &Path,
) -> Result<(PathBuf, PathBuf, String), String> {
    let (case_root, canonical_source) =
        resolve_existing_case_path(case_path, source_path, ExpectedPathKind::File)?;
    let relative = relative_case_path(&case_root, &canonical_source)?;
    ensure_safe_relative_path(&relative)?;
    Ok((case_root, canonical_source, relative))
}

pub fn fast_file_fingerprint(path: &Path) -> Result<FileFingerprint, String> {
    let metadata = fs::metadata(path).map_err(|error| {
        let code = if error.kind() == std::io::ErrorKind::NotFound {
            "FILE_NOT_FOUND"
        } else {
            "FILE_IO"
        };
        format!("{}: 读取文件信息失败 '{}': {}", code, path.display(), error)
    })?;
    let modified_ns = metadata
        .modified()
        .map_err(|error| {
            format!(
                "FILE_IO: 读取文件修改时间失败 '{}': {}",
                path.display(),
                error
            )
        })?
        .duration_since(UNIX_EPOCH)
        .map_err(|error| {
            format!(
                "FILE_IO: 解析文件修改时间失败 '{}': {}",
                path.display(),
                error
            )
        })?
        .as_nanos()
        .to_string();
    Ok(FileFingerprint {
        size_bytes: metadata.len(),
        modified_ns,
        sha256: String::new(),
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

pub fn accepted_backends(
    ocr_backends: Option<Vec<String>>,
    ocr_model: Option<String>,
) -> Vec<String> {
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

pub fn extractor_is_compatible(extractor: &OcrCacheExtractor, accepted: &[String]) -> bool {
    if extractor.kind != "ocr" || accepted.is_empty() {
        return true;
    }
    let stored = stored_backends(extractor);
    !stored.is_empty() && stored.iter().all(|backend| accepted.contains(backend))
}

fn expected_extractor_version(kind: &str) -> Option<&'static str> {
    match kind {
        "native" => Some(NATIVE_CACHE_EXTRACTOR_VERSION),
        "ocr" => Some(OCR_CACHE_EXTRACTOR_VERSION),
        _ => None,
    }
}

fn extractor_version_is_compatible(
    extractor: &OcrCacheExtractor,
    relative_source_path: &str,
) -> bool {
    match extractor.kind.as_str() {
        "native" => extractor.version == NATIVE_CACHE_EXTRACTOR_VERSION,
        "ocr" => {
            extractor.version == OCR_CACHE_EXTRACTOR_VERSION
                || (extractor.version == LEGACY_OCR_CACHE_EXTRACTOR_VERSION
                    && !Path::new(relative_source_path)
                        .extension()
                        .and_then(|value| value.to_str())
                        .is_some_and(|extension| extension.eq_ignore_ascii_case("pdf")))
        }
        _ => false,
    }
}

pub fn cache_is_valid(
    case_root: &Path,
    relative_source_path: &str,
    source_fingerprint: &FileFingerprint,
    accepted: &[String],
    mode: ValidationMode,
) -> bool {
    let body_path = match cache_body_path(case_root, relative_source_path) {
        Ok(path) => path,
        Err(_) => return false,
    };
    if !matches!(fs::metadata(&body_path), Ok(metadata) if metadata.is_file() && metadata.len() > 0)
    {
        return false;
    }
    let metadata_path = match cache_metadata_path(&body_path) {
        Ok(path) => path,
        Err(_) => return false,
    };
    let metadata: OcrCacheMetadata = match fs::read(&metadata_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
    {
        Some(metadata) => metadata,
        None => return false,
    };
    if !matches!(
        metadata.schema_version,
        LEGACY_OCR_CACHE_SCHEMA_VERSION | OCR_CACHE_SCHEMA_VERSION
    ) || normalize_contract_path(&metadata.source_relative_path)
        != normalize_contract_path(relative_source_path)
        || !extractor_version_is_compatible(&metadata.extractor, relative_source_path)
        || metadata.source_fingerprint.size_bytes != source_fingerprint.size_bytes
        || metadata.source_fingerprint.modified_ns != source_fingerprint.modified_ns
        || (mode == ValidationMode::Strict
            && metadata.source_fingerprint.sha256 != source_fingerprint.sha256)
        || !extractor_is_compatible(&metadata.extractor, accepted)
    {
        return false;
    }
    true
}

pub fn read_cache_text(
    case_root: &Path,
    source_path: &Path,
    relative_source_path: &str,
    accepted: &[String],
    mode: ValidationMode,
) -> Option<String> {
    let fingerprint = match mode {
        ValidationMode::Fast => fast_file_fingerprint(source_path).ok()?,
        ValidationMode::Strict => compute_file_fingerprint(source_path).ok()?,
    };
    if !cache_is_valid(
        case_root,
        relative_source_path,
        &fingerprint,
        accepted,
        mode,
    ) {
        return None;
    }
    let body_path = cache_body_path(case_root, relative_source_path).ok()?;
    match fs::read_to_string(body_path) {
        Ok(text) if !text.trim().is_empty() => Some(text.trim().to_string()),
        _ => None,
    }
}

fn build_extractor(kind: &str, backends: Option<Vec<String>>) -> Result<OcrCacheExtractor, String> {
    let version = expected_extractor_version(kind)
        .ok_or_else(|| format!("MISSING_CONFIG: 未知 OCR 缓存提取器类型：'{}'", kind))?;
    let normalized_backends = normalize_backends(backends);
    Ok(OcrCacheExtractor {
        kind: kind.to_string(),
        version: version.to_string(),
        model: None,
        backends: (!normalized_backends.is_empty()).then_some(normalized_backends),
    })
}

pub(crate) fn write_cache_text_sync(
    case_path: &Path,
    source_path: &Path,
    text: &str,
    expected_fingerprint: &FileFingerprint,
    extractor_kind: &str,
    ocr_backends: Option<Vec<String>>,
) -> Result<(), String> {
    let normalized = text.trim();
    if normalized.is_empty() {
        return Ok(());
    }
    let (case_root, source, relative) = resolve_case_source(case_path, source_path)?;
    let current = compute_file_fingerprint(&source)?;
    if &current != expected_fingerprint {
        return Err(format!(
            "FILE_CONFLICT: 源文件在正文提取期间发生变化，已拒绝写入缓存：'{}'",
            source.display()
        ));
    }
    let body_path = cache_body_path(&case_root, &relative)?;
    let metadata_path = cache_metadata_path(&body_path)?;
    let extractor = build_extractor(extractor_kind, ocr_backends)?;
    let metadata = OcrCacheMetadata {
        schema_version: OCR_CACHE_SCHEMA_VERSION,
        source_relative_path: relative,
        source_fingerprint: current.clone(),
        extractor,
        created_at: chrono::Utc::now().to_rfc3339(),
    };
    atomic_write_bytes(&body_path, normalized.as_bytes(), true, false)?;
    atomic_write_bytes(
        &metadata_path,
        &serde_json::to_vec_pretty(&metadata)
            .map_err(|error| format!("FILE_IO: 序列化 OCR 缓存元数据失败：{}", error))?,
        true,
        false,
    )?;
    let after = compute_file_fingerprint(&source)?;
    if after != current {
        let _ = fs::remove_file(&body_path);
        let _ = fs::remove_file(&metadata_path);
        return Err(format!(
            "FILE_CONFLICT: 源文件在缓存落盘期间发生变化，已撤销缓存：'{}'",
            source.display()
        ));
    }
    Ok(())
}

#[tauri::command]
pub async fn read_ocr_cache_text(
    case_path: String,
    absolute_file_path: String,
    ocr_backends: Option<Vec<String>>,
    ocr_model: Option<String>,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (case_root, source, relative) =
            resolve_case_source(Path::new(&case_path), Path::new(&absolute_file_path))?;
        Ok(read_cache_text(
            &case_root,
            &source,
            &relative,
            &accepted_backends(ocr_backends, ocr_model),
            ValidationMode::Strict,
        ))
    })
    .await
    .map_err(|error| format!("FILE_IO: OCR 缓存读取线程失败：{}", error))?
}

#[tauri::command]
pub async fn filter_uncached_ocr_files(
    case_path: String,
    files: Vec<OcrCacheFilterFile>,
    ocr_backends: Option<Vec<String>>,
    ocr_model: Option<String>,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let accepted = accepted_backends(ocr_backends, ocr_model);
        Ok(filter_uncached_ocr_files_sync_with(
            Path::new(&case_path),
            files,
            &accepted,
            compute_file_fingerprint,
        ))
    })
    .await
    .map_err(|error| format!("FILE_IO: OCR 缓存批量过滤线程失败：{}", error))?
}

fn filter_uncached_ocr_files_sync_with<F>(
    case_path: &Path,
    files: Vec<OcrCacheFilterFile>,
    accepted: &[String],
    mut strict_fingerprint: F,
) -> Vec<String>
where
    F: FnMut(&Path) -> Result<FileFingerprint, String>,
{
    let mut uncached = Vec::new();
    for file in files {
        let absolute_path = file.absolute_path;
        let resolved = resolve_case_source(case_path, Path::new(&absolute_path));
        let Ok((case_root, source, relative)) = resolved else {
            uncached.push(absolute_path);
            continue;
        };
        let Some(fast) = fast_file_fingerprint(&source).ok() else {
            uncached.push(absolute_path);
            continue;
        };
        if !cache_is_valid(&case_root, &relative, &fast, accepted, ValidationMode::Fast) {
            uncached.push(absolute_path);
            continue;
        }
        let Ok(strict) = strict_fingerprint(&source) else {
            // 文件可能在粗筛后被占用、删除或变化。把这一项降级为未缓存，
            // 让调用方重试该文件，但不要让单文件读取失败中断整个批次。
            uncached.push(absolute_path);
            continue;
        };
        if !cache_is_valid(
            &case_root,
            &relative,
            &strict,
            accepted,
            ValidationMode::Strict,
        ) {
            uncached.push(absolute_path);
        }
    }
    uncached
}

#[tauri::command]
pub async fn write_ocr_cache_text(
    case_path: String,
    absolute_file_path: String,
    text: String,
    expected_fingerprint: FileFingerprint,
    extractor_kind: String,
    ocr_backends: Option<Vec<String>>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        write_cache_text_sync(
            Path::new(&case_path),
            Path::new(&absolute_file_path),
            &text,
            &expected_fingerprint,
            &extractor_kind,
            ocr_backends,
        )
    })
    .await
    .map_err(|error| format!("FILE_IO: OCR 缓存写入线程失败：{}", error))?
}

pub fn list_cache_entries_sync(case_path: &Path) -> Result<Vec<OcrCacheEntry>, String> {
    let case_root = fs::canonicalize(case_path).map_err(|error| {
        format!(
            "FILE_IO: 案件路径无法访问 '{}': {}",
            case_path.display(),
            error
        )
    })?;
    let cache_root = case_root.join(".zhenguo").join("ocr");
    if !cache_root.is_dir() {
        return Ok(Vec::new());
    }
    let mut grouped = std::collections::BTreeMap::<String, OcrCacheEntry>::new();
    for entry in WalkBuilder::new(&cache_root)
        .hidden(false)
        .git_ignore(false)
        .git_exclude(false)
        .git_global(false)
        .follow_links(false)
        .build()
        .flatten()
    {
        if !entry
            .file_type()
            .is_some_and(|kind| kind.is_file() && !kind.is_symlink())
        {
            continue;
        }
        let Ok(relative_cache) = entry.path().strip_prefix(&cache_root) else {
            continue;
        };
        let normalized = normalize_path_string(relative_cache);
        let (relative_source, is_metadata) =
            if let Some(value) = normalized.strip_suffix(".txt.meta.json") {
                (value, true)
            } else if let Some(value) = normalized.strip_suffix(".txt") {
                (value, false)
            } else {
                continue;
            };
        if ensure_safe_relative_path(relative_source).is_err() {
            continue;
        }
        let current = grouped
            .entry(relative_source.to_string())
            .or_insert_with(|| OcrCacheEntry {
                absolute_cache_path: None,
                absolute_metadata_path: None,
                relative_source_path: relative_source.to_string(),
                absolute_source_path: normalize_path_string(&case_root.join(relative_source)),
            });
        if is_metadata {
            current.absolute_metadata_path = Some(normalize_path_string(entry.path()));
        } else {
            current.absolute_cache_path = Some(normalize_path_string(entry.path()));
        }
    }
    Ok(grouped.into_values().collect())
}

#[tauri::command]
pub async fn list_ocr_cache_entries(case_path: String) -> Result<Vec<OcrCacheEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || list_cache_entries_sync(Path::new(&case_path)))
        .await
        .map_err(|error| format!("FILE_IO: OCR 缓存枚举线程失败：{}", error))?
}

pub fn remove_cache_for_source(case_root: &Path, source_path: &Path) {
    let Ok(relative) = source_path
        .strip_prefix(case_root)
        .map(normalize_path_string)
    else {
        return;
    };
    let Ok(body_path) = cache_body_path(case_root, &relative) else {
        return;
    };
    let _ = fs::remove_file(&body_path);
    if let Ok(metadata_path) = cache_metadata_path(&body_path) {
        let _ = fs::remove_file(metadata_path);
    }
}

pub fn remove_cache_for_directory(case_root: &Path, target_path: &Path) {
    let Ok(relative) = target_path
        .strip_prefix(case_root)
        .map(normalize_path_string)
    else {
        return;
    };
    if ensure_safe_relative_path(&relative).is_err() {
        return;
    }
    let _ = fs::remove_dir_all(case_root.join(".zhenguo").join("ocr").join(relative));
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn seed_source() -> (tempfile::TempDir, PathBuf, PathBuf, String, FileFingerprint) {
        let directory = tempdir().expect("temp dir");
        let case_root = directory.path().join("case");
        let source = case_root.join("materials/合同.pdf");
        fs::create_dir_all(source.parent().expect("parent")).expect("source parent");
        fs::create_dir_all(case_root.join(".zhenguo/ocr")).expect("cache root");
        fs::write(&source, b"source contents").expect("source");
        let relative = "materials/合同.pdf".to_string();
        let fingerprint = compute_file_fingerprint(&source).expect("fingerprint");
        (directory, case_root, source, relative, fingerprint)
    }

    fn write_fixture(
        case_root: &Path,
        relative: &str,
        fingerprint: &FileFingerprint,
        kind: &str,
        version: &str,
        backends: &[&str],
    ) {
        let body = cache_body_path(case_root, relative).expect("body");
        fs::create_dir_all(body.parent().expect("parent")).expect("parent");
        fs::write(&body, "cached text").expect("body write");
        let metadata = OcrCacheMetadata {
            schema_version: OCR_CACHE_SCHEMA_VERSION,
            source_relative_path: relative.replace('/', "\\"),
            source_fingerprint: fingerprint.clone(),
            extractor: OcrCacheExtractor {
                kind: kind.to_string(),
                version: version.to_string(),
                model: None,
                backends: Some(backends.iter().map(|value| (*value).to_string()).collect()),
            },
            created_at: "2026-08-14T00:00:00Z".to_string(),
        };
        fs::write(
            cache_metadata_path(&body).expect("metadata path"),
            serde_json::to_vec(&metadata).expect("metadata json"),
        )
        .expect("metadata write");
    }

    #[test]
    fn fast_and_strict_validation_make_the_sha256_tradeoff_explicit() {
        let (_directory, case_root, _source, relative, fingerprint) = seed_source();
        let mut wrong_sha = fingerprint.clone();
        wrong_sha.sha256 = "different-same-size-content".to_string();
        write_fixture(
            &case_root,
            &relative,
            &wrong_sha,
            "ocr",
            OCR_CACHE_EXTRACTOR_VERSION,
            &["glm:glm-ocr"],
        );
        assert!(cache_is_valid(
            &case_root,
            &relative,
            &fingerprint,
            &["glm:glm-ocr".to_string()],
            ValidationMode::Fast,
        ));
        assert!(!cache_is_valid(
            &case_root,
            &relative,
            &fingerprint,
            &["glm:glm-ocr".to_string()],
            ValidationMode::Strict,
        ));
    }

    #[test]
    fn extractor_version_is_dispatched_by_kind() {
        let (_directory, case_root, _source, relative, fingerprint) = seed_source();
        write_fixture(
            &case_root,
            &relative,
            &fingerprint,
            "native",
            NATIVE_CACHE_EXTRACTOR_VERSION,
            &[],
        );
        assert!(cache_is_valid(
            &case_root,
            &relative,
            &fingerprint,
            &[],
            ValidationMode::Strict,
        ));
    }

    #[test]
    fn legacy_ocr_cache_is_invalidated_only_for_pdf_sources() {
        let (_directory, case_root, _source, _relative, fingerprint) = seed_source();
        let pdf_relative = "materials/old.pdf";
        write_fixture(
            &case_root,
            pdf_relative,
            &fingerprint,
            "ocr",
            LEGACY_OCR_CACHE_EXTRACTOR_VERSION,
            &["glm:glm-ocr"],
        );
        assert!(!cache_is_valid(
            &case_root,
            pdf_relative,
            &fingerprint,
            &["glm:glm-ocr".to_string()],
            ValidationMode::Strict,
        ));

        let image_relative = "materials/old.jpg";
        write_fixture(
            &case_root,
            image_relative,
            &fingerprint,
            "ocr",
            LEGACY_OCR_CACHE_EXTRACTOR_VERSION,
            &["glm:glm-ocr"],
        );
        assert!(cache_is_valid(
            &case_root,
            image_relative,
            &fingerprint,
            &["glm:glm-ocr".to_string()],
            ValidationMode::Strict,
        ));
    }

    #[test]
    fn legacy_schema_and_backend_subsets_are_supported() {
        let (_directory, case_root, _source, relative, fingerprint) = seed_source();
        write_fixture(
            &case_root,
            &relative,
            &fingerprint,
            "ocr",
            OCR_CACHE_EXTRACTOR_VERSION,
            &["glm:glm-ocr"],
        );
        let body = cache_body_path(&case_root, &relative).expect("body");
        let metadata_path = cache_metadata_path(&body).expect("metadata");
        let mut metadata: OcrCacheMetadata =
            serde_json::from_slice(&fs::read(&metadata_path).expect("read")).expect("parse");
        metadata.schema_version = LEGACY_OCR_CACHE_SCHEMA_VERSION;
        fs::write(metadata_path, serde_json::to_vec(&metadata).expect("json")).expect("write");
        assert!(cache_is_valid(
            &case_root,
            &relative,
            &fingerprint,
            &[
                "glm:glm-ocr".to_string(),
                "baidu:document_parse".to_string()
            ],
            ValidationMode::Strict,
        ));
        assert!(!cache_is_valid(
            &case_root,
            &relative,
            &fingerprint,
            &["baidu:document_parse".to_string()],
            ValidationMode::Strict,
        ));
    }

    #[test]
    fn strict_fingerprint_failure_marks_only_that_file_uncached() {
        let directory = tempdir().expect("temp dir");
        let case_root = directory.path().join("case");
        let locked_source = case_root.join("materials/locked.pdf");
        let cached_source = case_root.join("materials/cached.pdf");
        fs::create_dir_all(locked_source.parent().expect("materials")).expect("materials");

        for source in [&locked_source, &cached_source] {
            fs::write(source, b"source contents").expect("source");
            let relative = source
                .strip_prefix(&case_root)
                .expect("relative")
                .to_string_lossy()
                .replace('\\', "/");
            let fingerprint = compute_file_fingerprint(source).expect("fingerprint");
            write_fixture(
                &case_root,
                &relative,
                &fingerprint,
                "native",
                NATIVE_CACHE_EXTRACTOR_VERSION,
                &[],
            );
        }

        let locked_path = normalize_path_string(&locked_source);
        let cached_path = normalize_path_string(&cached_source);
        let uncached = filter_uncached_ocr_files_sync_with(
            &case_root,
            vec![
                OcrCacheFilterFile {
                    absolute_path: locked_path.clone(),
                },
                OcrCacheFilterFile {
                    absolute_path: cached_path,
                },
            ],
            &[],
            |source| {
                if source.ends_with("locked.pdf") {
                    Err("FILE_IO: simulated sharing violation".to_string())
                } else {
                    compute_file_fingerprint(source)
                }
            },
        );

        assert_eq!(uncached, vec![locked_path]);
    }
}
