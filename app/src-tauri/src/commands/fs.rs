use std::collections::HashSet;
use std::fs;
use std::io::{Read as IoRead, Seek, SeekFrom, Write as IoWrite};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use calamine::{open_workbook_auto, Data, Reader};
use encoding_rs::{GBK, UTF_16BE, UTF_16LE};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::Manager;
use tempfile::{Builder as TempFileBuilder, NamedTempFile};

use crate::commands::errors::{format_io_error, has_error_code, INPUT_TOO_HEAVY};
use crate::commands::path_guard::{
    canonicalize_case_root, ensure_within_case as ensure_path_within, is_link_or_reparse,
    normalize_path_string, reject_link_components, resolve_existing_case_path, resolve_new_path,
    ExpectedPathKind,
};
use crate::types::FileNode;

/// Known binary formats that need special extraction
// .xls 由 calamine 的 open_workbook_auto 支持，归入 OFFICE_EXTS 走 extract_spreadsheet。
pub(crate) const OFFICE_EXTS: &[&str] = &["docx", "pptx", "xlsx", "xls", "odt", "ods", "odp"];
const IMAGE_EXTS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "tiff", "tif", "avif", "heic", "heif", "svg",
];
const MEDIA_EXTS: &[&str] = &[
    "mp4", "webm", "mov", "avi", "mkv", "flv", "wmv", "m4v", "mp3", "wav", "ogg", "flac", "aac",
    "m4a", "wma",
];
// 真正缺少解析器的旧版 / 私有格式。提示用户转换为现代格式后再试。
pub(crate) const LEGACY_DOC_EXTS: &[&str] = &[
    "doc", "dot", "ppt", "pps", "wps", "et", "dps", "pages", "numbers", "key", "epub", "rtf",
];
pub(crate) const CASE_SYSTEM_DIRS: &[&str] = &[
    "materials",
    "evidence",
    "timeline",
    "drafts",
    "notes",
    "exports",
    ".zhenguo",
];
const DIRECTORY_ENTRIES_DEFAULT_MAX: usize = 100;
const DIRECTORY_ENTRIES_HARD_MAX: usize = 5_000;
const TEXT_RANGE_DEFAULT_LIMIT: u64 = 32768;
const TEXT_RANGE_HARD_LIMIT: u64 = 1024 * 1024;
const MAX_DIRECT_TEXT_BYTES: u64 = 32 * 1024 * 1024;
pub(crate) const MAX_PDF_BYTES: u64 = 64 * 1024 * 1024;
const PDF_RANGE_HARD_LIMIT: u64 = 4 * 1024 * 1024;
const MAX_OFFICE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES: usize = 10_000;
const MAX_ARCHIVE_UNCOMPRESSED_BYTES: u64 = 256 * 1024 * 1024;
const MAX_ARCHIVE_ENTRY_BYTES: u64 = 128 * 1024 * 1024;
const MAX_SPREADSHEET_SHEETS: usize = 200;
const MAX_SPREADSHEET_ROWS: usize = 100_000;
const MAX_SPREADSHEET_CELLS: usize = 2_000_000;
const MAX_EXTRACTED_TEXT_BYTES: usize = 64 * 1024 * 1024;

#[derive(Default)]
pub struct AuthorizedCaseRoots {
    roots: Mutex<HashSet<PathBuf>>,
    external_read_roots: Mutex<HashSet<PathBuf>>,
    external_write_roots: Mutex<HashSet<PathBuf>>,
}

impl AuthorizedCaseRoots {
    fn allow(&self, root: PathBuf) -> Result<(), String> {
        self.roots
            .lock()
            .map_err(|_| "FILE_IO: 案件路径授权状态锁已损坏".to_string())?
            .insert(root);
        Ok(())
    }

    fn contains(&self, path: &Path) -> Result<bool, String> {
        Ok(self
            .roots
            .lock()
            .map_err(|_| "FILE_IO: 案件路径授权状态锁已损坏".to_string())?
            .iter()
            .any(|root| path.starts_with(root)))
    }

    fn is_case_root(&self, path: &Path) -> Result<bool, String> {
        Ok(self
            .roots
            .lock()
            .map_err(|_| "FILE_IO: 案件路径授权状态锁已损坏".to_string())?
            .contains(path))
    }

    /// Roots protected from deletion. Only directories qualify: authorizing a
    /// destination *file* (evidence export, "save as") must not make that file
    /// undeletable for the rest of the session.
    fn is_authorized_root(&self, path: &Path) -> Result<bool, String> {
        if self.is_case_root(path)? {
            return Ok(true);
        }
        if !path.is_dir() {
            return Ok(false);
        }
        for roots in [&self.external_read_roots, &self.external_write_roots] {
            if roots
                .lock()
                .map_err(|_| "FILE_IO: 外部路径授权状态锁已损坏".to_string())?
                .contains(path)
            {
                return Ok(true);
            }
        }
        Ok(user_skills_root().as_deref() == Some(path))
    }

    fn allow_external(&self, path: PathBuf, write: bool) -> Result<(), String> {
        let roots = if write {
            &self.external_write_roots
        } else {
            &self.external_read_roots
        };
        roots
            .lock()
            .map_err(|_| "FILE_IO: 外部路径授权状态锁已损坏".to_string())?
            .insert(path);
        Ok(())
    }

    fn contains_external(&self, path: &Path, write: bool) -> Result<bool, String> {
        let roots = if write {
            &self.external_write_roots
        } else {
            &self.external_read_roots
        };
        Ok(roots
            .lock()
            .map_err(|_| "FILE_IO: 外部路径授权状态锁已损坏".to_string())?
            .iter()
            .any(|root| path == root || path.starts_with(root)))
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryEntriesResult {
    pub entries: Vec<FileNode>,
    pub truncated: bool,
    pub total: usize,
    pub depth_limit_reached: bool,
    pub issues: Vec<DirectoryEntryIssue>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryEntryIssue {
    pub path: String,
    pub message: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextFileRangeResult {
    pub text: String,
    pub total_bytes: u64,
    pub next_offset: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfFileInfo {
    pub size_bytes: u64,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileFingerprint {
    pub size_bytes: u64,
    pub modified_ns: String,
    pub sha256: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedCase {
    pub name: String,
    pub path: String,
    pub case_number: Option<String>,
    pub case_type: Option<String>,
    pub created_at: String,
}

fn is_windows_reserved_name(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end_matches([' ', '.'])
        .to_ascii_uppercase();

    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || stem
            .strip_prefix("COM")
            .and_then(|value| value.parse::<u8>().ok())
            .is_some_and(|value| (1..=9).contains(&value))
        || stem
            .strip_prefix("LPT")
            .and_then(|value| value.parse::<u8>().ok())
            .is_some_and(|value| (1..=9).contains(&value))
}

fn validate_case_name(name: &str) -> Result<&str, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("INVALID_CASE_NAME: 案件名称不能为空".to_string());
    }
    if trimmed.chars().count() > 120 {
        return Err("INVALID_CASE_NAME: 案件名称不能超过 120 个字符".to_string());
    }
    if matches!(trimmed, "." | "..") {
        return Err("INVALID_CASE_NAME: 案件名称不能是 . 或 ..".to_string());
    }
    if trimmed.ends_with([' ', '.']) {
        return Err("INVALID_CASE_NAME: 案件名称不能以空格或句点结尾".to_string());
    }
    if trimmed.chars().any(|character| {
        character.is_control()
            || matches!(
                character,
                '/' | '\\' | '<' | '>' | ':' | '"' | '|' | '?' | '*'
            )
    }) {
        return Err("INVALID_CASE_NAME: 案件名称包含路径分隔符或 Windows 不允许的字符".to_string());
    }
    if is_windows_reserved_name(trimmed) {
        return Err("INVALID_CASE_NAME: 案件名称不能使用 Windows 保留名".to_string());
    }

    Ok(trimmed)
}

fn is_json_path(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("json"))
}

fn backup_path(path: &Path) -> Result<PathBuf, String> {
    let file_name = path
        .file_name()
        .ok_or_else(|| format!("FILE_IO: 目标文件没有文件名：'{}'", path.display()))?;
    let mut backup_name = file_name.to_os_string();
    backup_name.push(".bak");
    Ok(path.with_file_name(backup_name))
}

fn persist_temp_file(
    temp_file: NamedTempFile,
    target: &Path,
    create_new: bool,
) -> Result<(), String> {
    let result = if create_new {
        temp_file.persist_noclobber(target)
    } else {
        temp_file.persist(target)
    };

    result
        .map(|persisted| {
            let _ = persisted.sync_all();
        })
        .map_err(|error| format_io_error("Failed to atomically replace", target, &error.error))
}

fn write_temp_file(parent: &Path, bytes: &[u8]) -> Result<NamedTempFile, String> {
    let mut temp_file = TempFileBuilder::new()
        .prefix(".maotouying-write-")
        .tempfile_in(parent)
        .map_err(|error| format_io_error("Failed to create temporary file in", parent, &error))?;
    temp_file
        .write_all(bytes)
        .map_err(|error| format_io_error("Failed to write temporary file in", parent, &error))?;
    temp_file
        .flush()
        .map_err(|error| format_io_error("Failed to flush temporary file in", parent, &error))?;
    temp_file
        .as_file()
        .sync_all()
        .map_err(|error| format_io_error("Failed to sync temporary file in", parent, &error))?;
    Ok(temp_file)
}

fn create_atomic_backup(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }

    let parent = path
        .parent()
        .ok_or_else(|| format!("FILE_IO: 目标文件没有父目录：'{}'", path.display()))?;
    let backup = backup_path(path)?;
    let mut temp_file = TempFileBuilder::new()
        .prefix(".maotouying-backup-")
        .tempfile_in(parent)
        .map_err(|error| format_io_error("Failed to create backup file in", parent, &error))?;
    let mut source = fs::File::open(path)
        .map_err(|error| format_io_error("Failed to open backup source", path, &error))?;
    std::io::copy(&mut source, &mut temp_file)
        .map_err(|error| format_io_error("Failed to copy backup source", path, &error))?;
    temp_file
        .flush()
        .map_err(|error| format_io_error("Failed to flush backup file", &backup, &error))?;
    temp_file
        .as_file()
        .sync_all()
        .map_err(|error| format_io_error("Failed to sync backup file", &backup, &error))?;
    persist_temp_file(temp_file, &backup, false)
}

pub(crate) fn atomic_write_bytes(
    path: &Path,
    bytes: &[u8],
    create_new: bool,
    keep_json_backup: bool,
) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("FILE_IO: 目标文件没有父目录：'{}'", path.display()))?;
    fs::create_dir_all(parent)
        .map_err(|error| format_io_error("Failed to create parent directory", parent, &error))?;

    if create_new && path.exists() {
        return Err(format!("FILE_EXISTS: 目标文件已存在：'{}'", path.display()));
    }

    let temp_file = write_temp_file(parent, bytes)?;
    if !create_new && keep_json_backup && is_json_path(path) {
        create_atomic_backup(path)?;
    }
    persist_temp_file(temp_file, path, create_new)
}

fn metadata_modified_ns(metadata: &fs::Metadata, path: &Path) -> Result<String, String> {
    metadata
        .modified()
        .map_err(|error| format_io_error("Failed to read modification time for", path, &error))?
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_nanos().to_string())
        .map_err(|error| {
            format!(
                "FILE_IO: Failed to normalize modification time for '{}': {}",
                path.display(),
                error
            )
        })
}

pub(crate) fn compute_file_fingerprint(path: &Path) -> Result<FileFingerprint, String> {
    let before = fs::metadata(path)
        .map_err(|error| format_io_error("Failed to inspect file", path, &error))?;
    if !before.is_file() {
        return Err(format!(
            "FILE_IO: Path is not a regular file: '{}'",
            path.display()
        ));
    }
    let before_modified_ns = metadata_modified_ns(&before, path)?;

    let mut file = fs::File::open(path)
        .map_err(|error| format_io_error("Failed to open file", path, &error))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0_u8; 1024 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|error| format_io_error("Failed to hash file", path, &error))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }

    let after = fs::metadata(path)
        .map_err(|error| format_io_error("Failed to recheck file", path, &error))?;
    let after_modified_ns = metadata_modified_ns(&after, path)?;
    if before.len() != after.len() || before_modified_ns != after_modified_ns {
        return Err(format!(
            "FILE_IO: 文件在读取期间发生变化，请重试：'{}'",
            path.display()
        ));
    }

    Ok(FileFingerprint {
        size_bytes: after.len(),
        modified_ns: after_modified_ns,
        sha256: format!("{:x}", hasher.finalize()),
    })
}

fn ensure_file_size_within(path: &Path, max_bytes: u64, label: &str) -> Result<u64, String> {
    let metadata = fs::metadata(path)
        .map_err(|error| format_io_error("Failed to inspect file", path, &error))?;
    if !metadata.is_file() {
        return Err(format!(
            "FILE_IO: Path is not a regular file: '{}'",
            path.display()
        ));
    }
    if metadata.len() > max_bytes {
        return Err(format!(
            "INPUT_TOO_HEAVY: {} 大小为 {:.1} MB，超过 {:.1} MB 的安全上限 || hint: 请先拆分或压缩文件后重试。",
            label,
            metadata.len() as f64 / 1_048_576.0,
            max_bytes as f64 / 1_048_576.0,
        ));
    }
    Ok(metadata.len())
}

fn validate_zip_archive_budget(path: &Path) -> Result<(), String> {
    let file = fs::File::open(path)
        .map_err(|error| format_io_error("Failed to open archive", path, &error))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|error| {
        format!(
            "FILE_IO: Failed to read ZIP archive '{}': {}",
            path.display(),
            error
        )
    })?;
    if archive.len() > MAX_ARCHIVE_ENTRIES {
        return Err(format!(
            "INPUT_TOO_HEAVY: 压缩容器包含 {} 个条目，超过 {} 个安全上限。",
            archive.len(),
            MAX_ARCHIVE_ENTRIES
        ));
    }

    let mut total_uncompressed = 0_u64;
    for index in 0..archive.len() {
        let entry = archive
            .by_index(index)
            .map_err(|error| format!("FILE_IO: Failed to inspect ZIP entry: {}", error))?;
        if entry.size() > MAX_ARCHIVE_ENTRY_BYTES {
            return Err(format!(
                "INPUT_TOO_HEAVY: 压缩容器条目 '{}' 解压后超过 {:.1} MB 安全上限。",
                entry.name(),
                MAX_ARCHIVE_ENTRY_BYTES as f64 / 1_048_576.0,
            ));
        }
        total_uncompressed = total_uncompressed
            .checked_add(entry.size())
            .ok_or_else(|| "INPUT_TOO_HEAVY: 压缩容器解压大小溢出。".to_string())?;
        if total_uncompressed > MAX_ARCHIVE_UNCOMPRESSED_BYTES {
            return Err(format!(
                "INPUT_TOO_HEAVY: 压缩容器预计解压 {:.1} MB，超过 {:.1} MB 安全上限。",
                total_uncompressed as f64 / 1_048_576.0,
                MAX_ARCHIVE_UNCOMPRESSED_BYTES as f64 / 1_048_576.0,
            ));
        }
    }
    Ok(())
}

fn ensure_extracted_text_budget(text: String, label: &str) -> Result<String, String> {
    if text.len() > MAX_EXTRACTED_TEXT_BYTES {
        return Err(format!(
            "INPUT_TOO_HEAVY: {}提取结果约 {:.1} MB，超过 {:.1} MB 安全上限。",
            label,
            text.len() as f64 / 1_048_576.0,
            MAX_EXTRACTED_TEXT_BYTES as f64 / 1_048_576.0,
        ));
    }
    Ok(text)
}

#[tauri::command]
pub async fn get_file_fingerprint(
    authorized_roots: tauri::State<'_, AuthorizedCaseRoots>,
    path: String,
) -> Result<FileFingerprint, String> {
    let resolved = resolve_authorized_path(
        &authorized_roots,
        Path::new(&path),
        AuthorizedPathAccess::Read,
    )?;
    tauri::async_runtime::spawn_blocking(move || compute_file_fingerprint(&resolved))
        .await
        .map_err(|error| format!("FILE_IO: 文件指纹线程失败：{}", error))?
}

#[tauri::command]
pub fn authorize_case_assets(
    app: tauri::AppHandle,
    authorized_roots: tauri::State<'_, AuthorizedCaseRoots>,
    case_path: String,
) -> Result<(), String> {
    let case_root = canonicalize_case_root(Path::new(&case_path))?;
    let has_metadata = case_root.join(".zhenguo").join("case.json").is_file();
    let has_legacy_markers =
        case_root.join("drafts").is_dir() && case_root.join("evidence").is_dir();
    if !has_metadata && !has_legacy_markers {
        return Err(format!(
            "PATH_OUT_OF_CASE: 拒绝授权非案件目录的 asset 访问：'{}'",
            case_root.display()
        ));
    }

    app.asset_protocol_scope()
        .allow_directory(&case_root, true)
        .map_err(|error| {
            format!(
                "FILE_IO: 无法授权案件资源目录 '{}': {}",
                case_root.display(),
                error
            )
        })?;
    authorized_roots.allow(case_root)
}

#[derive(Clone, Copy)]
pub(crate) enum AuthorizedPathAccess {
    Read,
    Write,
}

fn user_skills_root() -> Option<PathBuf> {
    let root = dirs::home_dir()?.join(".zhenguo").join("skills");
    if root.exists() {
        fs::canonicalize(root).ok()
    } else {
        resolve_new_path(&root).ok()
    }
}

fn path_is_authorized(
    authorized_roots: &AuthorizedCaseRoots,
    path: &Path,
    access: AuthorizedPathAccess,
) -> Result<bool, String> {
    if authorized_roots.contains(path)? {
        return Ok(true);
    }
    if user_skills_root().is_some_and(|root| path == root || path.starts_with(root)) {
        return Ok(true);
    }
    match access {
        // Write access implies read access: a caller allowed to overwrite a
        // path must also be able to verify it afterwards (evidence export
        // fingerprints its own output), and `createCase` already grants
        // readWrite for exactly this reason.
        AuthorizedPathAccess::Read => Ok(authorized_roots.contains_external(path, false)?
            || authorized_roots.contains_external(path, true)?),
        AuthorizedPathAccess::Write => authorized_roots.contains_external(path, true),
    }
}

pub(crate) fn resolve_authorized_path(
    authorized_roots: &AuthorizedCaseRoots,
    requested: &Path,
    access: AuthorizedPathAccess,
) -> Result<PathBuf, String> {
    let resolved = if requested.exists() {
        reject_link_components(requested)?;
        let metadata = fs::symlink_metadata(requested)
            .map_err(|error| format_io_error("Failed to inspect path", requested, &error))?;
        if is_link_or_reparse(&metadata) {
            return Err(format!(
                "PATH_OUT_OF_CASE: 拒绝访问符号链接或 junction：'{}'",
                requested.display()
            ));
        }
        fs::canonicalize(requested)
            .map_err(|error| format_io_error("Failed to canonicalize path", requested, &error))?
    } else if matches!(access, AuthorizedPathAccess::Write) {
        resolve_new_path(requested)?
    } else {
        return Err(format!(
            "FILE_NOT_FOUND: Path does not exist: '{}'",
            requested.display()
        ));
    };

    if path_is_authorized(authorized_roots, &resolved, access)? {
        Ok(resolved)
    } else {
        Err(format!(
            "PATH_OUT_OF_CASE: 路径未获得案件或用户选择授权：'{}'",
            requested.display()
        ))
    }
}

#[tauri::command]
pub fn authorize_external_path(
    authorized_roots: tauri::State<'_, AuthorizedCaseRoots>,
    path: String,
    access: String,
) -> Result<(), String> {
    let requested = Path::new(&path);
    match access.as_str() {
        "read" => {
            let resolved = resolve_authorization_target(requested, false)?;
            authorized_roots.allow_external(resolved, false)
        }
        "write" => {
            let resolved = resolve_authorization_target(requested, true)?;
            authorized_roots.allow_external(resolved, true)
        }
        "readWrite" => {
            let resolved = resolve_authorization_target(requested, true)?;
            authorized_roots.allow_external(resolved.clone(), false)?;
            authorized_roots.allow_external(resolved, true)
        }
        _ => Err("MISSING_CONFIG: 外部路径授权 access 必须是 read、write 或 readWrite".to_string()),
    }
}

fn resolve_authorization_target(path: &Path, allow_new: bool) -> Result<PathBuf, String> {
    if path.exists() {
        reject_link_components(path)?;
        let metadata = fs::symlink_metadata(path).map_err(|error| {
            format_io_error("Failed to inspect authorization target", path, &error)
        })?;
        if is_link_or_reparse(&metadata) {
            return Err(format!(
                "PATH_OUT_OF_CASE: 不能授权符号链接或 junction：'{}'",
                path.display()
            ));
        }
        return fs::canonicalize(path).map_err(|error| {
            format_io_error("Failed to canonicalize authorization target", path, &error)
        });
    }
    if allow_new {
        return resolve_new_path(path);
    }
    Err(format!(
        "FILE_NOT_FOUND: 待授权路径不存在：'{}'",
        path.display()
    ))
}

fn resolve_case_file_target(
    case_path: &str,
    path: &str,
    overwrite: bool,
) -> Result<(PathBuf, PathBuf), String> {
    let target = PathBuf::from(path);

    if target.exists() {
        if !overwrite {
            return Err(format!(
                "FILE_EXISTS: 目标文件已存在：'{}'",
                target.display()
            ));
        }
        return resolve_existing_case_path(Path::new(case_path), &target, ExpectedPathKind::File);
    }

    if overwrite {
        return Err(format!(
            "FILE_NOT_FOUND: 要覆盖的目标文件不存在：'{}'",
            target.display()
        ));
    }

    let case_root = canonicalize_case_root(Path::new(case_path))?;
    let resolved_target = resolve_new_path(&target)?;
    ensure_path_within(&case_root, &resolved_target)?;
    Ok((case_root, resolved_target))
}

fn write_case_bytes(
    case_path: &str,
    path: &str,
    bytes: &[u8],
    overwrite: bool,
) -> Result<(), String> {
    let (case_root, target) = resolve_case_file_target(case_path, path, overwrite)?;
    let parent = target
        .parent()
        .ok_or_else(|| format!("FILE_IO: 目标文件没有父目录：'{}'", target.display()))?;
    fs::create_dir_all(parent).map_err(|error| {
        format!(
            "FILE_IO: Failed to create parent dirs for '{}': {}",
            target.display(),
            error
        )
    })?;
    let canonical_parent = fs::canonicalize(parent).map_err(|error| {
        format!(
            "FILE_IO: Failed to canonicalize parent '{}': {}",
            parent.display(),
            error
        )
    })?;
    ensure_path_within(&case_root, &canonical_parent)?;

    atomic_write_bytes(&target, bytes, !overwrite, true)
}

fn create_case_sync(
    parent_dir: String,
    name: String,
    case_number: Option<String>,
    case_type: Option<String>,
) -> Result<CreatedCase, String> {
    let safe_name = validate_case_name(&name)?.to_string();
    let canonical_parent = fs::canonicalize(&parent_dir).map_err(|error| {
        format!(
            "FILE_IO: Failed to canonicalize case parent '{}': {}",
            parent_dir, error
        )
    })?;
    if !canonical_parent.is_dir() {
        return Err(format!("FILE_IO: 案件存放位置不是目录：'{}'", parent_dir));
    }

    let case_path = canonical_parent.join(&safe_name);
    if case_path.exists() {
        return Err(format!(
            "FILE_EXISTS: 目标目录已存在：'{}'",
            case_path.display()
        ));
    }

    fs::create_dir(&case_path).map_err(|error| {
        format!(
            "FILE_IO: Failed to create case '{}': {}",
            case_path.display(),
            error
        )
    })?;

    let result = (|| -> Result<CreatedCase, String> {
        for directory in CASE_SYSTEM_DIRS {
            fs::create_dir(case_path.join(directory)).map_err(|error| {
                format!(
                    "FILE_IO: Failed to create case directory '{}': {}",
                    directory, error
                )
            })?;
        }

        let now = chrono::Utc::now().to_rfc3339();
        let metadata = serde_json::json!({
            "name": safe_name,
            "case_number": case_number.as_deref().filter(|value| !value.trim().is_empty()),
            "case_type": case_type.as_deref().filter(|value| !value.trim().is_empty()),
            "created_at": now,
            "updated_at": now,
            "version": 1,
        });
        let metadata_path = case_path.join(".zhenguo").join("case.json");
        atomic_write_bytes(
            &metadata_path,
            &serde_json::to_vec_pretty(&metadata).map_err(|error| {
                format!("FILE_IO: Failed to serialize case metadata: {}", error)
            })?,
            true,
            false,
        )?;

        Ok(CreatedCase {
            name: safe_name.clone(),
            path: case_path.to_string_lossy().to_string(),
            case_number: case_number.filter(|value| !value.trim().is_empty()),
            case_type: case_type.filter(|value| !value.trim().is_empty()),
            created_at: now,
        })
    })();

    if result.is_err() {
        let _ = fs::remove_dir_all(&case_path);
    }
    result
}

#[tauri::command]
pub fn create_case(
    authorized_roots: tauri::State<'_, AuthorizedCaseRoots>,
    parent_dir: String,
    name: String,
    case_number: Option<String>,
    case_type: Option<String>,
) -> Result<CreatedCase, String> {
    let parent = resolve_authorized_path(
        &authorized_roots,
        Path::new(&parent_dir),
        AuthorizedPathAccess::Write,
    )?;
    create_case_sync(
        parent.to_string_lossy().to_string(),
        name,
        case_number,
        case_type,
    )
}

#[tauri::command]
pub fn write_case_file(
    case_path: String,
    path: String,
    contents: String,
    overwrite: Option<bool>,
) -> Result<(), String> {
    write_case_bytes(
        &case_path,
        &path,
        contents.as_bytes(),
        overwrite.unwrap_or(false),
    )
}

fn write_case_file_if_fingerprint_sync(
    case_path: String,
    path: String,
    contents: String,
    expected: FileFingerprint,
) -> Result<FileFingerprint, String> {
    let (_, target) = resolve_case_file_target(&case_path, &path, true)?;
    let current = compute_file_fingerprint(&target)?;
    if current != expected {
        return Err(format!(
            "FILE_CONFLICT: 文件已被外部程序修改，已拒绝覆盖：'{}' || hint: 请重新加载并比较差异后再保存。",
            target.display()
        ));
    }
    write_case_bytes(&case_path, &path, contents.as_bytes(), true)?;
    compute_file_fingerprint(&target)
}

#[tauri::command]
pub async fn write_case_file_if_fingerprint(
    case_path: String,
    path: String,
    contents: String,
    expected: FileFingerprint,
) -> Result<FileFingerprint, String> {
    tauri::async_runtime::spawn_blocking(move || {
        write_case_file_if_fingerprint_sync(case_path, path, contents, expected)
    })
    .await
    .map_err(|error| format!("FILE_IO: 文件校验写入线程失败：{}", error))?
}

#[tauri::command]
pub fn write_case_file_bytes(
    case_path: String,
    path: String,
    data: String,
    overwrite: Option<bool>,
) -> Result<(), String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    let bytes = STANDARD
        .decode(&data)
        .map_err(|error| format!("FILE_IO: Base64 decode error: {}", error))?;
    write_case_bytes(&case_path, &path, &bytes, overwrite.unwrap_or(false))
}

#[tauri::command]
pub fn read_file(
    authorized_roots: tauri::State<'_, AuthorizedCaseRoots>,
    path: String,
) -> Result<String, String> {
    let resolved = resolve_authorized_path(
        &authorized_roots,
        Path::new(&path),
        AuthorizedPathAccess::Read,
    )?;
    let path = normalize_path_string(&resolved);
    let p = resolved.as_path();
    let metadata =
        fs::metadata(p).map_err(|error| format_io_error("Failed to inspect file", p, &error))?;
    if !metadata.is_file() {
        return Err(format!("FILE_IO: Path is not a file: '{}'", path));
    }
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    if ext == "pdf" || OFFICE_EXTS.contains(&ext.as_str()) {
        ensure_file_size_within(
            p,
            if ext == "pdf" {
                MAX_PDF_BYTES
            } else {
                MAX_OFFICE_BYTES
            },
            if ext == "pdf" {
                "PDF 文件"
            } else {
                "Office 文件"
            },
        )?;
        if let Some(cached) = read_cache(p) {
            return Ok(cached);
        }
    }

    match ext.as_str() {
        "pdf" => extract_pdf_text(&path),
        e if OFFICE_EXTS.contains(&e) => extract_office_text(&path, e),
        e if IMAGE_EXTS.contains(&e) => {
            let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            Ok(format!("[Image: {} ({:.1} KB)]", p.file_name().unwrap_or_default().to_string_lossy(), size as f64 / 1024.0))
        }
        e if MEDIA_EXTS.contains(&e) => {
            let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            Ok(format!("[Media: {} ({:.1} MB)]", p.file_name().unwrap_or_default().to_string_lossy(), size as f64 / 1048576.0))
        }
        e if LEGACY_DOC_EXTS.contains(&e) => {
            Ok(format!(
                "[Document: {} — 暂不支持 .{} 格式，请先将文件另存为现代格式（.docx / .xlsx / .pptx）后再试]",
                p.file_name().unwrap_or_default().to_string_lossy(),
                e
            ))
        }
        _ => {
            match decode_text_file(&path) {
                Ok(content) => Ok(content),
                Err(error) if has_error_code(&error, INPUT_TOO_HEAVY) => Err(error),
                Err(_) => {
                    let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                    Ok(format!("[Binary file: {} ({:.1} KB)]",
                        p.file_name().unwrap_or_default().to_string_lossy(), size as f64 / 1024.0))
                }
            }
        }
    }
}

#[tauri::command]
pub fn read_docx_file_bytes(
    authorized_roots: tauri::State<'_, AuthorizedCaseRoots>,
    path: String,
) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};

    let resolved = resolve_authorized_path(
        &authorized_roots,
        Path::new(&path),
        AuthorizedPathAccess::Read,
    )?;
    let path = normalize_path_string(&resolved);
    let p = resolved.as_path();
    let metadata =
        fs::metadata(p).map_err(|error| format_io_error("Failed to inspect DOCX", p, &error))?;
    if !metadata.is_file() {
        return Err(format!("FILE_IO: Path is not a file: '{}'", path));
    }

    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    if ext != "docx" {
        return Err(format!("FILE_IO: Path is not a DOCX file: '{}'", path));
    }
    ensure_file_size_within(p, MAX_OFFICE_BYTES, "DOCX 文件")?;

    fs::read(&path)
        .map(|bytes| STANDARD.encode(bytes))
        .map_err(|e| format!("FILE_IO: Failed to read DOCX '{}': {}", path, e))
}

#[tauri::command]
pub fn read_pdf_file_bytes(
    authorized_roots: tauri::State<'_, AuthorizedCaseRoots>,
    path: String,
) -> Result<tauri::ipc::Response, String> {
    let canonical_path = resolve_authorized_pdf(&authorized_roots, Path::new(&path))?;
    read_pdf_bytes(&canonical_path).map(tauri::ipc::Response::new)
}

#[tauri::command]
pub fn get_pdf_file_info(
    authorized_roots: tauri::State<'_, AuthorizedCaseRoots>,
    path: String,
) -> Result<PdfFileInfo, String> {
    let canonical_path = resolve_authorized_pdf(&authorized_roots, Path::new(&path))?;
    let metadata = fs::metadata(&canonical_path)
        .map_err(|error| format_io_error("Failed to inspect PDF", &canonical_path, &error))?;
    Ok(PdfFileInfo {
        size_bytes: metadata.len(),
    })
}

#[tauri::command]
pub fn read_pdf_file_range(
    authorized_roots: tauri::State<'_, AuthorizedCaseRoots>,
    path: String,
    offset: u64,
    length: u64,
) -> Result<tauri::ipc::Response, String> {
    let canonical_path = resolve_authorized_pdf(&authorized_roots, Path::new(&path))?;
    read_pdf_range(&canonical_path, offset, length).map(tauri::ipc::Response::new)
}

fn resolve_authorized_pdf(
    authorized_roots: &AuthorizedCaseRoots,
    requested_path: &Path,
) -> Result<PathBuf, String> {
    let canonical_path = fs::canonicalize(requested_path)
        .map_err(|error| format_io_error("Failed to resolve PDF", requested_path, &error))?;
    if !authorized_roots.contains(&canonical_path)? {
        return Err(format!(
            "PATH_OUT_OF_CASE: PDF 文件未获得当前案件访问授权：'{}'",
            canonical_path.display()
        ));
    }
    validate_pdf_file(&canonical_path)?;
    Ok(canonical_path)
}

fn validate_pdf_file(path: &Path) -> Result<u64, String> {
    let metadata = fs::metadata(path)
        .map_err(|error| format_io_error("Failed to inspect PDF", path, &error))?;
    if !metadata.is_file() {
        return Err(format!("FILE_IO: Path is not a file: '{}'", path.display()));
    }
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("");
    if !extension.eq_ignore_ascii_case("pdf") {
        return Err(format!(
            "FILE_IO: Path is not a PDF file: '{}'",
            path.display()
        ));
    }
    Ok(metadata.len())
}

fn read_pdf_bytes(path: &Path) -> Result<Vec<u8>, String> {
    validate_pdf_file(path)?;
    ensure_file_size_within(path, MAX_PDF_BYTES, "PDF 文件")?;

    fs::read(path).map_err(|error| format_io_error("Failed to read PDF", path, &error))
}

fn read_pdf_range(path: &Path, offset: u64, length: u64) -> Result<Vec<u8>, String> {
    let total_bytes = validate_pdf_file(path)?;
    if length == 0 || length > PDF_RANGE_HARD_LIMIT {
        return Err(format!(
            "INPUT_TOO_HEAVY: PDF 单次范围读取必须在 1 字节到 {} MB 之间。",
            PDF_RANGE_HARD_LIMIT / 1024 / 1024
        ));
    }
    if offset > total_bytes {
        return Err(format!(
            "FILE_IO: PDF 范围起点 {} 超过文件大小 {}。",
            offset, total_bytes
        ));
    }

    let readable = (total_bytes - offset).min(length) as usize;
    let mut file = fs::File::open(path)
        .map_err(|error| format_io_error("Failed to open PDF", path, &error))?;
    file.seek(SeekFrom::Start(offset))
        .map_err(|error| format_io_error("Failed to seek PDF", path, &error))?;
    let mut bytes = vec![0; readable];
    file.read_exact(&mut bytes)
        .map_err(|error| format_io_error("Failed to read PDF range", path, &error))?;
    Ok(bytes)
}

pub(crate) fn decode_text_file(path: &str) -> Result<String, String> {
    ensure_file_size_within(Path::new(path), MAX_DIRECT_TEXT_BYTES, "文本文件")?;
    let bytes =
        fs::read(path).map_err(|e| format!("FILE_IO: Failed to read file '{}': {}", path, e))?;

    if bytes.is_empty() {
        return Ok(String::new());
    }

    let bytes = match String::from_utf8(bytes) {
        Ok(content) => return Ok(content),
        Err(error) => error.into_bytes(),
    };

    if let Some(content) = decode_utf16_with_bom(&bytes) {
        return Ok(content);
    }

    if bytes.iter().take(1024).any(|byte| *byte == 0) {
        return Err("FILE_IO: binary file".to_string());
    }

    if let Some(content) = GBK.decode_without_bom_handling_and_without_replacement(&bytes) {
        return Ok(content.into_owned());
    }

    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

fn decode_utf16_with_bom(bytes: &[u8]) -> Option<String> {
    if bytes.len() < 2 {
        return None;
    }

    if bytes.starts_with(&[0xFF, 0xFE]) {
        let (decoded, _, had_errors) = UTF_16LE.decode(&bytes[2..]);
        if !had_errors {
            return Some(decoded.into_owned());
        }
    }

    if bytes.starts_with(&[0xFE, 0xFF]) {
        let (decoded, _, had_errors) = UTF_16BE.decode(&bytes[2..]);
        if !had_errors {
            return Some(decoded.into_owned());
        }
    }

    None
}

/// Pre-process a file and cache the extracted text.
#[tauri::command]
pub fn preprocess_file(
    authorized_roots: tauri::State<'_, AuthorizedCaseRoots>,
    path: String,
) -> Result<String, String> {
    let resolved = resolve_authorized_path(
        &authorized_roots,
        Path::new(&path),
        AuthorizedPathAccess::Read,
    )?;
    preprocess_file_unchecked(normalize_path_string(&resolved))
}

// Internal-only parser entry used after a trusted case-scoped walker or an
// already-authorized document command has resolved the path. This is not IPC.
pub(crate) fn preprocess_file_unchecked(path: String) -> Result<String, String> {
    let p = Path::new(&path);
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    let text = match ext.as_str() {
        "pdf" => extract_pdf_text(&path)?,
        e if OFFICE_EXTS.contains(&e) => extract_office_text(&path, e)?,
        e if LEGACY_DOC_EXTS.contains(&e) => {
            return Err(format!(
                "UNSUPPORTED_FORMAT: 暂不支持 .{} 格式{}",
                e,
                legacy_office_conversion_hint(e),
            ));
        }
        _ => return Ok("no preprocessing needed".to_string()),
    };

    write_cache(p, &text)?;
    Ok(text)
}

fn legacy_office_conversion_hint(ext: &str) -> String {
    let suggestion = match ext {
        "doc" => "请用 Word 或 WPS 将文件「另存为 .docx」后再试。",
        "dot" => "请用 Word 或 WPS 将模板文件「另存为 .docx」后再试。",
        "ppt" => "请用 PowerPoint 或 WPS 将文件「另存为 .pptx」后再试。",
        "pps" => "请用 PowerPoint 或 WPS 将放映文件「另存为 .pptx」后再试。",
        "wps" => "请用 WPS 将文件「另存为 .docx」后再试。",
        "et" => "请用 WPS 将文件「另存为 .xlsx」后再试。",
        "dps" => "请用 WPS 将文件「另存为 .pptx」后再试。",
        "pages" => "请在 Pages 中将文件导出为 .docx 后再试。",
        "numbers" => "请在 Numbers 中将文件导出为 .xlsx 后再试。",
        "key" => "请在 Keynote 中将文件导出为 .pptx 后再试。",
        "rtf" => "请用 Word 或 WPS 将文件「另存为 .docx」后再试。",
        "epub" => "暂不支持 EPUB；可考虑先导出为 PDF。",
        _ => "",
    };
    if suggestion.is_empty() {
        String::new()
    } else {
        format!(" || hint: {}", suggestion)
    }
}

#[tauri::command]
// Global-read exemption: case opening and AI path resolution call this before
// a case root can be authorized (`ai-tools/shared/case-paths.ts`). It returns
// only a canonical path; subsequent reads and writes enforce authorization.
pub fn canonicalize_path(path: String) -> Result<String, String> {
    fs::canonicalize(&path)
        .map(|resolved| normalize_path_string(&resolved))
        .map_err(|e| format!("FILE_IO: Failed to canonicalize '{}': {}", path, e))
}

fn cache_root_dir() -> PathBuf {
    dirs::cache_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("zhenguo")
        .join("preprocessed")
}

fn cache_key_for(original: &Path) -> String {
    let resolved = fs::canonicalize(original).unwrap_or_else(|_| original.to_path_buf());
    let normalized = normalize_path_string(&resolved);
    Sha256::digest(normalized.as_bytes())
        .iter()
        .take(8)
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn cache_path_for(original: &Path) -> PathBuf {
    let file_name = original
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .replace(['/', '\\', ':'], "_");

    cache_root_dir().join(format!("{}-{}.txt", cache_key_for(original), file_name))
}

const PREPROCESSED_CACHE_SCHEMA_VERSION: u32 = 2;
const PREPROCESSED_PARSER_VERSION: &str = "maotouying-document-parser-2026-07-13";

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PreprocessedCacheMetadata {
    schema_version: u32,
    parser_version: String,
    source_fingerprint: FileFingerprint,
}

fn cache_metadata_path(cache_path: &Path) -> Result<PathBuf, String> {
    let file_name = cache_path.file_name().ok_or_else(|| {
        format!(
            "FILE_IO: Cache path has no file name: '{}'",
            cache_path.display()
        )
    })?;
    let mut metadata_name = file_name.to_os_string();
    metadata_name.push(".meta.json");
    Ok(cache_path.with_file_name(metadata_name))
}

fn find_case_root(path: &Path) -> Option<PathBuf> {
    let start = if path.is_dir() { path } else { path.parent()? };

    start
        .ancestors()
        .find(|ancestor| ancestor.join(".zhenguo").join("case.json").is_file())
        .map(Path::to_path_buf)
}

fn cleanup_global_ocr_cache_for_deleted_path(target_path: &Path, deleted_dir: bool) {
    let Some(case_root) = find_case_root(target_path) else {
        return;
    };

    if deleted_dir {
        crate::commands::ocr_cache::remove_cache_for_directory(&case_root, target_path);
        return;
    }
    crate::commands::ocr_cache::remove_cache_for_source(&case_root, target_path);
}

fn read_cache(original: &Path) -> Option<String> {
    let cache_path = cache_path_for(original);
    let metadata_path = cache_metadata_path(&cache_path).ok()?;
    let metadata: PreprocessedCacheMetadata =
        serde_json::from_str(&fs::read_to_string(metadata_path).ok()?).ok()?;
    if metadata.schema_version != PREPROCESSED_CACHE_SCHEMA_VERSION
        || metadata.parser_version != PREPROCESSED_PARSER_VERSION
        || metadata.source_fingerprint != compute_file_fingerprint(original).ok()?
    {
        return None;
    }
    fs::read_to_string(&cache_path).ok()
}

fn write_cache(original: &Path, text: &str) -> Result<(), String> {
    let cache_path = cache_path_for(original);
    let metadata_path = cache_metadata_path(&cache_path)?;
    let metadata = PreprocessedCacheMetadata {
        schema_version: PREPROCESSED_CACHE_SCHEMA_VERSION,
        parser_version: PREPROCESSED_PARSER_VERSION.to_string(),
        source_fingerprint: compute_file_fingerprint(original)?,
    };
    atomic_write_bytes(&cache_path, text.as_bytes(), false, false)?;
    atomic_write_bytes(
        &metadata_path,
        &serde_json::to_vec_pretty(&metadata)
            .map_err(|error| format!("FILE_IO: Failed to serialize cache metadata: {}", error))?,
        false,
        true,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn create_case_includes_timeline_workspace_directory() {
        let parent = tempdir().expect("case parent");
        let created = create_case_sync(
            parent.path().to_string_lossy().to_string(),
            "timeline-case".to_string(),
            None,
            None,
        )
        .expect("create case");
        let case_path = Path::new(&created.path);

        for directory in [
            "materials",
            "evidence",
            "timeline",
            "drafts",
            "notes",
            "exports",
            ".zhenguo",
        ] {
            assert!(case_path.join(directory).is_dir(), "missing {directory}");
        }
    }

    #[test]
    fn cache_path_is_not_created_beside_original_file() {
        let cache_path = cache_path_for(Path::new("E:/cases/demo/materials/contract.pdf"));
        let normalized = cache_path.to_string_lossy().replace('\\', "/");

        assert!(!normalized.contains("/materials/.cache/"));
        assert!(normalized.contains("zhenguo/preprocessed"));
        assert!(normalized.ends_with(".txt"));
    }

    #[test]
    fn cache_path_is_unique_for_different_source_paths() {
        let a = cache_path_for(Path::new("E:/cases/demo/materials/contract.pdf"));
        let b = cache_path_for(Path::new("E:/cases/demo/evidence/contract.pdf"));

        assert_ne!(a, b);
    }

    #[test]
    fn recursive_directory_listing_has_no_implicit_depth_limit() {
        let directory = tempdir().expect("temp dir");
        let mut nested = directory.path().to_path_buf();
        for depth in 1..=12 {
            nested = nested.join(format!("level-{depth}"));
            fs::create_dir(&nested).expect("create nested directory");
        }
        let deepest_file = nested.join("deep.txt");
        fs::write(&deepest_file, b"deep content").expect("seed deepest file");
        let deepest_path = normalize_path_string(
            &fs::canonicalize(&deepest_file).expect("canonical deepest file"),
        );
        let roots = AuthorizedCaseRoots::default();
        roots
            .allow(fs::canonicalize(directory.path()).expect("canonical directory"))
            .expect("authorize directory");

        let result = list_directory_entries_sync(
            &roots,
            directory.path().to_string_lossy().to_string(),
            Some(true),
            Some(5_000),
            None,
        )
        .expect("recursive listing");

        assert!(!result.truncated);
        assert!(!result.depth_limit_reached);
        assert!(result
            .entries
            .iter()
            .any(|entry| entry.path == deepest_path));
    }

    #[test]
    fn pdf_binary_reader_accepts_pdf_and_rejects_other_extensions() {
        let directory = tempdir().expect("temp dir");
        let pdf_path = directory.path().join("document.PDF");
        let text_path = directory.path().join("document.txt");
        fs::write(&pdf_path, b"%PDF-1.4\n%%EOF").expect("seed PDF");
        fs::write(&text_path, b"not a PDF").expect("seed text");

        assert_eq!(
            read_pdf_bytes(&pdf_path).expect("PDF bytes"),
            b"%PDF-1.4\n%%EOF"
        );
        assert!(read_pdf_bytes(&text_path)
            .expect_err("non-PDF should fail")
            .contains("not a PDF file"));
    }

    #[test]
    fn pdf_range_reader_returns_only_the_requested_slice() {
        let directory = tempdir().expect("temp dir");
        let pdf_path = directory.path().join("document.pdf");
        fs::write(&pdf_path, b"%PDF-1.7\n0123456789\n%%EOF").expect("seed PDF");

        assert_eq!(
            read_pdf_range(&pdf_path, 9, 10).expect("PDF range"),
            b"0123456789"
        );
        assert!(read_pdf_range(&pdf_path, 0, PDF_RANGE_HARD_LIMIT + 1)
            .expect_err("oversized range should fail")
            .starts_with("INPUT_TOO_HEAVY:"));
    }

    #[test]
    fn authorized_case_roots_include_hidden_internal_pdfs_but_not_outside_files() {
        let case_directory = tempdir().expect("case dir");
        let outside_directory = tempdir().expect("outside dir");
        let internal_directory = case_directory.path().join(".zhenguo");
        fs::create_dir_all(&internal_directory).expect("internal dir");
        let catalog_path = internal_directory.join("evidence-book-catalog.pdf");
        let outside_path = outside_directory.path().join("outside.pdf");
        fs::write(&catalog_path, b"%PDF-1.7\n%%EOF").expect("catalog PDF");
        fs::write(&outside_path, b"%PDF-1.7\n%%EOF").expect("outside PDF");

        let roots = AuthorizedCaseRoots::default();
        roots
            .allow(fs::canonicalize(case_directory.path()).expect("canonical case"))
            .expect("authorize case");

        assert!(roots
            .contains(&fs::canonicalize(&catalog_path).expect("canonical catalog"))
            .expect("check catalog"));
        assert!(!roots
            .contains(&fs::canonicalize(&outside_path).expect("canonical outside"))
            .expect("check outside"));
    }

    #[test]
    fn guarded_file_commands_share_case_and_external_authorization_boundaries() {
        let case_directory = tempdir().expect("case dir");
        let outside_directory = tempdir().expect("outside dir");
        let inside_file = case_directory.path().join("inside.txt");
        let outside_file = outside_directory.path().join("outside.txt");
        fs::write(&inside_file, b"inside").expect("inside file");
        fs::write(&outside_file, b"outside").expect("outside file");

        let roots = AuthorizedCaseRoots::default();
        roots
            .allow(fs::canonicalize(case_directory.path()).expect("canonical case"))
            .expect("authorize case");

        assert!(resolve_authorized_path(&roots, &inside_file, AuthorizedPathAccess::Read).is_ok());
        assert!(resolve_authorized_path(
            &roots,
            &case_directory.path().join("new").join("draft.md"),
            AuthorizedPathAccess::Write,
        )
        .is_ok());
        assert!(
            resolve_authorized_path(&roots, &outside_file, AuthorizedPathAccess::Read)
                .expect_err("outside read")
                .starts_with("PATH_OUT_OF_CASE:")
        );
        assert!(resolve_authorized_path(
            &roots,
            &outside_directory.path().join("new.md"),
            AuthorizedPathAccess::Write,
        )
        .expect_err("outside write")
        .starts_with("PATH_OUT_OF_CASE:"));

        let canonical_outside =
            fs::canonicalize(outside_directory.path()).expect("canonical outside");
        roots
            .allow_external(canonical_outside.clone(), false)
            .expect("authorize external read");
        assert!(resolve_authorized_path(&roots, &outside_file, AuthorizedPathAccess::Read).is_ok());
        assert!(resolve_authorized_path(
            &roots,
            &outside_directory.path().join("still-read-only.md"),
            AuthorizedPathAccess::Write,
        )
        .expect_err("read-only authorization")
        .starts_with("PATH_OUT_OF_CASE:"));

        roots
            .allow_external(canonical_outside, true)
            .expect("authorize external write");
        assert!(resolve_authorized_path(
            &roots,
            &outside_directory.path().join("export.pdf"),
            AuthorizedPathAccess::Write,
        )
        .is_ok());
    }

    #[test]
    fn guarded_new_paths_reject_parent_traversal_and_case_root_deletion() {
        let case_directory = tempdir().expect("case dir");
        let roots = AuthorizedCaseRoots::default();
        roots
            .allow(fs::canonicalize(case_directory.path()).expect("canonical case"))
            .expect("authorize case");

        let traversal = case_directory
            .path()
            .join("drafts")
            .join("..")
            .join("..")
            .join("escape.md");
        assert!(
            resolve_authorized_path(&roots, &traversal, AuthorizedPathAccess::Write)
                .expect_err("parent traversal")
                .starts_with("PATH_OUT_OF_CASE:")
        );

        assert!(
            delete_file_sync(&roots, case_directory.path().to_string_lossy().to_string())
                .expect_err("case root deletion")
                .starts_with("PATH_OUT_OF_CASE:")
        );
        assert!(case_directory.path().exists());
    }

    #[test]
    fn delete_rejects_external_authorization_root_but_allows_its_child() {
        let external_directory = tempdir().expect("external dir");
        let child = external_directory.path().join("child");
        fs::create_dir(&child).expect("child directory");
        let canonical_external =
            fs::canonicalize(external_directory.path()).expect("canonical external root");
        let roots = AuthorizedCaseRoots::default();
        roots
            .allow_external(canonical_external, true)
            .expect("authorize external write root");

        assert!(delete_file_sync(
            &roots,
            external_directory.path().to_string_lossy().to_string(),
        )
        .expect_err("external root deletion")
        .starts_with("PATH_OUT_OF_CASE:"));
        assert!(external_directory.path().exists());

        delete_file_sync(&roots, child.to_string_lossy().to_string())
            .expect("authorized child should remain deletable");
        assert!(!child.exists());
    }

    #[test]
    fn write_authorization_also_grants_read_so_exports_can_verify_themselves() {
        let external_directory = tempdir().expect("external dir");
        let destination = external_directory.path().join("evidence.pdf");
        fs::write(&destination, b"%PDF-1.4").expect("destination file");
        let roots = AuthorizedCaseRoots::default();
        roots
            .allow_external(
                fs::canonicalize(external_directory.path()).expect("canonical external root"),
                true,
            )
            .expect("authorize external write root");

        // Evidence export copies the PDF (Write) and then fingerprints it (Read).
        resolve_authorized_path(&roots, &destination, AuthorizedPathAccess::Write)
            .expect("write access on a write root");
        resolve_authorized_path(&roots, &destination, AuthorizedPathAccess::Read)
            .expect("write authorization must imply read access");
    }

    #[test]
    fn authorizing_a_destination_file_does_not_make_it_undeletable() {
        let external_directory = tempdir().expect("external dir");
        let destination = external_directory.path().join("exported.pdf");
        fs::write(&destination, b"%PDF-1.4").expect("destination file");
        let roots = AuthorizedCaseRoots::default();
        // "Save as" authorizes the destination *file*, not its directory.
        roots
            .allow_external(
                fs::canonicalize(&destination).expect("canonical destination"),
                true,
            )
            .expect("authorize destination file");

        delete_file_sync(&roots, destination.to_string_lossy().to_string())
            .expect("an authorized destination file must stay deletable");
        assert!(!destination.exists());
    }

    #[cfg(unix)]
    #[test]
    fn guarded_commands_reject_symlink_components_even_when_the_target_is_inside() {
        use std::os::unix::fs::symlink;

        let case_directory = tempdir().expect("case dir");
        let inside_directory = case_directory.path().join("inside");
        fs::create_dir(&inside_directory).expect("inside directory");
        fs::write(inside_directory.join("file.txt"), b"inside").expect("inside file");
        let link = case_directory.path().join("linked");
        symlink(&inside_directory, &link).expect("symlink");

        let roots = AuthorizedCaseRoots::default();
        roots
            .allow(fs::canonicalize(case_directory.path()).expect("canonical case"))
            .expect("authorize case");
        assert!(resolve_authorized_path(
            &roots,
            &link.join("file.txt"),
            AuthorizedPathAccess::Read,
        )
        .expect_err("symlink component")
        .starts_with("PATH_OUT_OF_CASE:"));
    }

    #[cfg(unix)]
    #[test]
    fn authorized_case_roots_reject_internal_symlinks_that_escape_the_case() {
        use std::os::unix::fs::symlink;

        let case_directory = tempdir().expect("case dir");
        let outside_directory = tempdir().expect("outside dir");
        let internal_directory = case_directory.path().join(".zhenguo");
        fs::create_dir_all(&internal_directory).expect("internal dir");
        let outside_path = outside_directory.path().join("outside.pdf");
        let link_path = internal_directory.join("evidence-book-catalog.pdf");
        fs::write(&outside_path, b"%PDF-1.7\n%%EOF").expect("outside PDF");
        symlink(&outside_path, &link_path).expect("catalog symlink");

        let roots = AuthorizedCaseRoots::default();
        roots
            .allow(fs::canonicalize(case_directory.path()).expect("canonical case"))
            .expect("authorize case");

        assert!(!roots
            .contains(&fs::canonicalize(&link_path).expect("canonical link target"))
            .expect("check link target"));
    }

    #[test]
    fn atomic_json_write_keeps_the_previous_complete_backup() {
        let directory = tempdir().expect("temp dir");
        let target = directory.path().join("case.json");
        fs::write(&target, br#"{"version":1}"#).expect("seed json");

        atomic_write_bytes(&target, br#"{"version":2}"#, false, true).expect("atomic write");

        assert_eq!(fs::read(&target).expect("new json"), br#"{"version":2}"#);
        assert_eq!(
            fs::read(directory.path().join("case.json.bak")).expect("backup json"),
            br#"{"version":1}"#,
        );
    }

    #[test]
    fn fingerprint_detects_same_size_content_changes() {
        let directory = tempdir().expect("temp dir");
        let target = directory.path().join("draft.md");
        fs::write(&target, b"abcd").expect("seed file");
        let before = compute_file_fingerprint(&target).expect("before fingerprint");

        fs::write(&target, b"wxyz").expect("replace file");
        let after = compute_file_fingerprint(&target).expect("after fingerprint");

        assert_eq!(before.size_bytes, after.size_bytes);
        assert_ne!(before.sha256, after.sha256);
    }

    #[test]
    fn compare_and_swap_refuses_to_overwrite_external_changes() {
        let directory = tempdir().expect("temp dir");
        let target = directory.path().join("draft.md");
        fs::write(&target, b"original").expect("seed file");
        let expected = compute_file_fingerprint(&target).expect("expected fingerprint");
        fs::write(&target, b"external").expect("external edit");

        let error = write_case_file_if_fingerprint_sync(
            directory.path().to_string_lossy().to_string(),
            target.to_string_lossy().to_string(),
            "editor save".to_string(),
            expected,
        )
        .expect_err("stale save must fail");

        assert!(error.starts_with("FILE_CONFLICT:"));
        assert_eq!(
            fs::read(&target).expect("preserved external edit"),
            b"external"
        );
    }

    #[test]
    fn delete_missing_path_has_a_structured_not_found_error() {
        let directory = tempdir().expect("temp dir");
        let missing = directory.path().join("missing.json");
        let roots = AuthorizedCaseRoots::default();
        roots
            .allow(fs::canonicalize(directory.path()).expect("canonical directory"))
            .expect("authorize directory");

        let error = delete_file_sync(&roots, missing.to_string_lossy().to_string())
            .expect_err("missing path must fail");

        assert!(error.starts_with("FILE_NOT_FOUND:"));
    }

    #[test]
    fn rust_case_name_boundary_rejects_path_segments_and_reserved_names() {
        for invalid in [".", "..", "a/b", "a\\b", "CON", "name. "] {
            assert!(validate_case_name(invalid).is_err(), "accepted {invalid:?}");
        }
        assert_eq!(
            validate_case_name("合同纠纷").expect("valid name"),
            "合同纠纷"
        );
        assert!(validate_case_name(&"案".repeat(120)).is_ok());
        assert!(validate_case_name(&"案".repeat(121)).is_err());
    }

    #[test]
    fn read_text_file_range_preserves_utf8_across_continuations() {
        let directory = tempdir().expect("temp dir");
        let target = directory.path().join("contract.txt");
        let original = "中华人民共和国合同法".repeat(2000);
        fs::write(&target, original.as_bytes()).expect("seed utf-8 file");

        let mut offset = 0_u64;
        let mut combined = String::new();
        loop {
            let range = read_text_file_range_unchecked(
                target.to_string_lossy().to_string(),
                Some(offset),
                Some(8192),
            )
            .expect("read text range");
            assert!(!range.text.contains('\u{fffd}'));
            assert!(range.next_offset >= offset);
            combined.push_str(&range.text);
            if range.next_offset >= range.total_bytes {
                assert_eq!(range.next_offset, range.total_bytes);
                break;
            }
            assert!(range.next_offset > offset);
            offset = range.next_offset;
        }

        assert_eq!(combined, original);

        let middle =
            read_text_file_range_unchecked(target.to_string_lossy().to_string(), Some(1), Some(8))
                .expect("read from continuation byte");
        assert!(!middle.text.contains('\u{fffd}'));
        assert_eq!(middle.text, "华人");
        assert_eq!(middle.next_offset, 9);
    }
}

fn extract_pdf_text(path: &str) -> Result<String, String> {
    let extracted = crate::commands::pdf_processing::extract_pdf_native_markdown(Path::new(path))?;
    ensure_extracted_text_budget(extracted, "PDF ")
}

/// Extract text from Office Open XML formats, converting to Markdown.
fn extract_office_text(path: &str, ext: &str) -> Result<String, String> {
    ensure_file_size_within(Path::new(path), MAX_OFFICE_BYTES, "Office 文件")?;
    if ext != "xls" {
        validate_zip_archive_budget(Path::new(path))?;
    }

    // Spreadsheets: use calamine (supports xlsx, xls, ods)
    let extracted = if matches!(ext, "xlsx" | "xls" | "ods") {
        extract_spreadsheet(path)?
    } else if ext == "docx" {
        // DOCX: prefer docx-rs, then fall back to ZIP/XML extraction for incompatible files.
        match extract_docx_with_library(path) {
            Ok(markdown) => Ok(markdown),
            Err(primary_error) => {
                let file = fs::File::open(path).map_err(|e| {
                    format!(
                        "FILE_IO: Failed to open DOCX '{}' for fallback extraction: {}",
                        path, e
                    )
                })?;
                let mut archive = zip::ZipArchive::new(file).map_err(|e| {
                    format!("FILE_IO: Failed to read DOCX ZIP archive '{}': {}", path, e)
                })?;
                extract_docx_markdown(&mut archive).map_err(|fallback_error| {
                    format!(
                        "DOCX parsing failed: {}; fallback XML extraction also failed: {}",
                        primary_error, fallback_error
                    )
                })
            }
        }?
    } else {
        // PPTX and ODF: use ZIP-based parsing.
        let file = fs::File::open(path)
            .map_err(|e| format!("FILE_IO: Failed to open '{}': {}", path, e))?;
        let mut archive = zip::ZipArchive::new(file)
            .map_err(|e| format!("FILE_IO: Failed to read ZIP archive '{}': {}", path, e))?;

        match ext {
            "pptx" => extract_pptx_markdown(&mut archive),
            "odt" | "odp" => extract_odf_text(&mut archive),
            _ => Ok("[Unsupported format]".to_string()),
        }?
    };

    ensure_extracted_text_budget(extracted, "Office ")
}

/// Extract DOCX using docx-rs library for proper structural parsing.
fn extract_docx_with_library(path: &str) -> Result<String, String> {
    ensure_file_size_within(Path::new(path), MAX_OFFICE_BYTES, "DOCX 文件")?;
    let bytes =
        fs::read(path).map_err(|e| format!("FILE_IO: Failed to read DOCX '{}': {}", path, e))?;
    let docx = docx_rs::read_docx(&bytes)
        .map_err(|e| format!("FILE_IO: Failed to parse DOCX '{}': {:?}", path, e))?;

    let mut result = String::new();

    for child in docx.document.children {
        match child {
            docx_rs::DocumentChild::Paragraph(para) => {
                let mut para_text = String::new();
                let mut is_heading = false;
                let mut heading_level: u8 = 1;

                // Check paragraph style for headings
                if let Some(style) = &para.property.style {
                    let style_val = &style.val;
                    if style_val.contains("Heading") || style_val.contains("heading") {
                        is_heading = true;
                        // Extract level number
                        for ch in style_val.chars() {
                            if ch.is_ascii_digit() {
                                heading_level = ch.to_digit(10).unwrap_or(1) as u8;
                                break;
                            }
                        }
                    }
                }

                // Check for list (numbering)
                let is_list = para.property.numbering_property.is_some();

                // Extract text from runs
                for child in &para.children {
                    if let docx_rs::ParagraphChild::Run(run) = child {
                        let is_bold = run.run_property.bold.is_some();
                        let is_italic = run.run_property.italic.is_some();

                        for run_child in &run.children {
                            if let docx_rs::RunChild::Text(text) = run_child {
                                let t = &text.text;
                                if is_bold && is_italic {
                                    para_text.push_str(&format!("***{}***", t));
                                } else if is_bold {
                                    para_text.push_str(&format!("**{}**", t));
                                } else if is_italic {
                                    para_text.push_str(&format!("*{}*", t));
                                } else {
                                    para_text.push_str(t);
                                }
                            }
                        }
                    }
                }

                let text = para_text.trim().to_string();
                if text.is_empty() {
                    continue;
                }

                if is_heading {
                    let prefix = "#".repeat(heading_level as usize);
                    result.push_str(&format!("{} {}\n\n", prefix, text));
                } else if is_list {
                    result.push_str(&format!("- {}\n", text));
                } else {
                    result.push_str(&text);
                    result.push_str("\n\n");
                }
            }
            docx_rs::DocumentChild::Table(table) => {
                let mut rows: Vec<Vec<String>> = Vec::new();
                for row in &table.rows {
                    let docx_rs::TableChild::TableRow(tr) = row;
                    let mut cells: Vec<String> = Vec::new();
                    for cell in &tr.cells {
                        let docx_rs::TableRowChild::TableCell(tc) = cell;
                        let mut cell_text = String::new();
                        for child in &tc.children {
                            if let docx_rs::TableCellContent::Paragraph(para) = child {
                                for pchild in &para.children {
                                    if let docx_rs::ParagraphChild::Run(run) = pchild {
                                        for rc in &run.children {
                                            if let docx_rs::RunChild::Text(t) = rc {
                                                cell_text.push_str(&t.text);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        cells.push(cell_text.trim().replace('|', "\\|"));
                    }
                    rows.push(cells);
                }
                if !rows.is_empty() {
                    let max_cols = rows.iter().map(|r| r.len()).max().unwrap_or(0);
                    for (i, row) in rows.iter().enumerate() {
                        let mut padded = row.clone();
                        padded.resize(max_cols, String::new());
                        result.push_str("| ");
                        result.push_str(&padded.join(" | "));
                        result.push_str(" |\n");
                        if i == 0 {
                            result.push('|');
                            for _ in 0..max_cols {
                                result.push_str(" --- |");
                            }
                            result.push('\n');
                        }
                    }
                    result.push('\n');
                }
            }
            _ => {}
        }
    }

    if result.trim().is_empty() {
        // Fallback to ZIP-based extraction
        let file = fs::File::open(path).map_err(|e| e.to_string())?;
        let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
        extract_docx_markdown(&mut archive)
    } else {
        Ok(result)
    }
}

fn read_zip_file(archive: &mut zip::ZipArchive<fs::File>, name: &str) -> Option<String> {
    let file = archive.by_name(name).ok()?;
    if file.size() > MAX_ARCHIVE_ENTRY_BYTES {
        return None;
    }
    let mut content = String::new();
    file.take(MAX_ARCHIVE_ENTRY_BYTES + 1)
        .read_to_string(&mut content)
        .ok()?;
    if content.len() > MAX_ARCHIVE_ENTRY_BYTES as usize {
        return None;
    }
    Some(content)
}

fn decode_xml_entities(text: &str) -> String {
    text.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&#10;", "\n")
        .replace("&#13;", "")
}

/// Extract DOCX to Markdown preserving headings, paragraphs, lists, tables, bold/italic.
fn extract_docx_markdown(archive: &mut zip::ZipArchive<fs::File>) -> Result<String, String> {
    let xml = read_zip_file(archive, "word/document.xml")
        .ok_or_else(|| "No document.xml found".to_string())?;

    let mut result = String::new();
    let mut i = 0;
    let chars: Vec<char> = xml.chars().collect();
    let len = chars.len();

    let mut paragraph_text = String::new();
    let mut is_heading = false;
    let mut heading_level: u8 = 1;
    let mut is_bold = false;
    let mut is_italic = false;
    let mut in_table = false;
    let mut table_row: Vec<String> = Vec::new();
    let mut table_cell_text = String::new();
    let mut in_cell = false;
    let mut is_first_table_row = true;
    let mut in_list_item = false;

    while i < len {
        if chars[i] == '<' {
            i += 1;
            let is_closing = i < len && chars[i] == '/';
            if is_closing {
                i += 1;
            }

            let mut tag_name = String::new();
            while i < len && chars[i] != '>' && chars[i] != ' ' && chars[i] != '/' {
                tag_name.push(chars[i]);
                i += 1;
            }

            let mut tag_content = String::new();
            while i < len && chars[i] != '>' {
                tag_content.push(chars[i]);
                i += 1;
            }
            if i < len {
                i += 1;
            }

            match tag_name.as_str() {
                "w:p" if !is_closing => {
                    paragraph_text.clear();
                    is_heading = false;
                    in_list_item = false;
                }
                "w:p" if is_closing => {
                    let text = paragraph_text.trim().to_string();
                    if !text.is_empty() {
                        if in_table && in_cell {
                            table_cell_text = text;
                        } else if is_heading {
                            let prefix = "#".repeat(heading_level as usize);
                            result.push_str(&format!("{} {}\n\n", prefix, text));
                        } else if in_list_item {
                            result.push_str(&format!("- {}\n", text));
                        } else {
                            result.push_str(&text);
                            result.push_str("\n\n");
                        }
                    }
                    paragraph_text.clear();
                }
                "w:pStyle" if !is_closing => {
                    if tag_content.contains("Heading") || tag_content.contains("heading") {
                        is_heading = true;
                        if let Some(pos) = tag_content.find("Heading") {
                            let after = &tag_content[pos + 7..];
                            if let Some(ch) = after.chars().next() {
                                if ch.is_ascii_digit() {
                                    heading_level = ch.to_digit(10).unwrap_or(1) as u8;
                                }
                            }
                        }
                    }
                    if tag_content.contains("ListParagraph")
                        || tag_content.contains("listParagraph")
                    {
                        in_list_item = true;
                    }
                }
                "w:b"
                    if !is_closing
                        && !tag_content.contains("w:val=\"0\"")
                        && !tag_content.contains("w:val=\"false\"") =>
                {
                    is_bold = true;
                }
                "w:i"
                    if !is_closing
                        && !tag_content.contains("w:val=\"0\"")
                        && !tag_content.contains("w:val=\"false\"") =>
                {
                    is_italic = true;
                }
                "w:r" if is_closing => {
                    is_bold = false;
                    is_italic = false;
                }
                "w:t" if !is_closing => {
                    let mut text = String::new();
                    while i < len {
                        if chars[i] == '<' {
                            break;
                        }
                        text.push(chars[i]);
                        i += 1;
                    }
                    let decoded = decode_xml_entities(&text);
                    if is_bold && is_italic {
                        paragraph_text.push_str(&format!("***{}***", decoded));
                    } else if is_bold {
                        paragraph_text.push_str(&format!("**{}**", decoded));
                    } else if is_italic {
                        paragraph_text.push_str(&format!("*{}*", decoded));
                    } else {
                        paragraph_text.push_str(&decoded);
                    }
                }
                "w:tbl" if !is_closing => {
                    in_table = true;
                    is_first_table_row = true;
                }
                "w:tbl" if is_closing => {
                    in_table = false;
                    result.push('\n');
                }
                "w:tr" if !is_closing => {
                    table_row.clear();
                }
                "w:tr" if is_closing && !table_row.is_empty() => {
                    result.push_str("| ");
                    result.push_str(&table_row.join(" | "));
                    result.push_str(" |\n");
                    if is_first_table_row {
                        result.push('|');
                        for _ in &table_row {
                            result.push_str(" --- |");
                        }
                        result.push('\n');
                        is_first_table_row = false;
                    }
                }
                "w:tc" if !is_closing => {
                    in_cell = true;
                    table_cell_text.clear();
                }
                "w:tc" if is_closing => {
                    table_row.push(table_cell_text.trim().to_string());
                    in_cell = false;
                    table_cell_text.clear();
                }
                _ => {}
            }
        } else {
            i += 1;
        }
    }

    if result.trim().is_empty() {
        Ok("[Could not extract structured text from DOCX]".to_string())
    } else {
        Ok(result)
    }
}

/// Extract PPTX to Markdown with slide numbers and structure.
fn extract_pptx_markdown(archive: &mut zip::ZipArchive<fs::File>) -> Result<String, String> {
    let mut slide_names: Vec<String> = (0..archive.len())
        .filter_map(|i| archive.by_index(i).ok().map(|f| f.name().to_string()))
        .filter(|n| n.starts_with("ppt/slides/slide") && n.ends_with(".xml"))
        .collect();

    // Sort by slide number
    slide_names.sort_by(|a, b| {
        let num_a = a
            .trim_start_matches("ppt/slides/slide")
            .trim_end_matches(".xml")
            .parse::<u32>()
            .unwrap_or(0);
        let num_b = b
            .trim_start_matches("ppt/slides/slide")
            .trim_end_matches(".xml")
            .parse::<u32>()
            .unwrap_or(0);
        num_a.cmp(&num_b)
    });

    let mut result = String::new();

    for (idx, slide_name) in slide_names.iter().enumerate() {
        let xml = match read_zip_file(archive, slide_name) {
            Some(x) => x,
            None => continue,
        };

        result.push_str(&format!("## Slide {}\n\n", idx + 1));

        // Extract text from <a:t>...</a:t> tags, group by <a:p>...</a:p> paragraphs
        // Use string split approach to avoid byte/char index mismatch with CJK characters
        let mut paragraphs: Vec<String> = Vec::new();

        for para_part in xml.split("<a:p") {
            let mut para_text = String::new();
            for t_part in para_part.split("<a:t") {
                if let Some(close_pos) = t_part.find("</a:t>") {
                    if let Some(gt_pos) = t_part.find('>') {
                        if gt_pos < close_pos {
                            let text = &t_part[gt_pos + 1..close_pos];
                            para_text.push_str(&decode_xml_entities(text));
                        }
                    }
                }
            }
            let trimmed = para_text.trim().to_string();
            if !trimmed.is_empty() {
                paragraphs.push(trimmed);
            }
        }

        // First paragraph is usually the slide title
        if let Some(title) = paragraphs.first() {
            result.push_str(&format!("**{}**\n\n", title));
            for para in paragraphs.iter().skip(1) {
                result.push_str(&format!("- {}\n", para));
            }
        }
        result.push('\n');
    }

    if result.trim().is_empty() {
        Ok("[Could not extract text from PPTX]".to_string())
    } else {
        Ok(result)
    }
}

/// Extract spreadsheet to Markdown using calamine (supports xlsx, xls, ods).
fn extract_spreadsheet(path: &str) -> Result<String, String> {
    let mut workbook = open_workbook_auto(path)
        .map_err(|e| format!("FILE_IO: Failed to open spreadsheet '{}': {}", path, e))?;

    let mut result = String::new();
    let sheet_names = workbook.sheet_names().to_vec();
    if sheet_names.len() > MAX_SPREADSHEET_SHEETS {
        return Err(format!(
            "INPUT_TOO_HEAVY: 工作簿包含 {} 个工作表，超过 {} 个安全上限。",
            sheet_names.len(),
            MAX_SPREADSHEET_SHEETS,
        ));
    }
    let mut total_rows = 0_usize;
    let mut total_cells = 0_usize;

    for sheet_name in &sheet_names {
        if let Ok(range) = workbook.worksheet_range(sheet_name) {
            if range.is_empty() {
                continue;
            }

            if sheet_names.len() > 1 {
                result.push_str(&format!("## {}\n\n", sheet_name));
            }

            let mut rows: Vec<Vec<String>> = Vec::new();
            let mut max_cols = 0;

            for row in range.rows() {
                total_rows += 1;
                total_cells = total_cells.saturating_add(row.len());
                if total_rows > MAX_SPREADSHEET_ROWS || total_cells > MAX_SPREADSHEET_CELLS {
                    return Err(format!(
                        "INPUT_TOO_HEAVY: 工作簿超过 {} 行或 {} 个单元格的安全上限。",
                        MAX_SPREADSHEET_ROWS, MAX_SPREADSHEET_CELLS,
                    ));
                }
                let cells: Vec<String> = row
                    .iter()
                    .map(|cell| match cell {
                        Data::Empty => String::new(),
                        Data::String(s) => s.clone(),
                        Data::Float(f) => {
                            if *f == (*f as i64) as f64 {
                                format!("{}", *f as i64)
                            } else {
                                format!("{:.2}", f)
                            }
                        }
                        Data::Int(i) => i.to_string(),
                        Data::Bool(b) => b.to_string(),
                        Data::DateTime(dt) => format!("{}", dt),
                        Data::DateTimeIso(s) => s.clone(),
                        Data::DurationIso(s) => s.clone(),
                        Data::Error(e) => format!("ERR:{:?}", e),
                    })
                    .collect();
                if cells.len() > max_cols {
                    max_cols = cells.len();
                }
                rows.push(cells);
            }

            // Skip empty sheets
            if rows.is_empty() || max_cols == 0 {
                continue;
            }

            for (i, row) in rows.iter().enumerate() {
                let mut padded = row.clone();
                padded.resize(max_cols, String::new());
                // Escape pipe characters in cell values
                let escaped: Vec<String> = padded.iter().map(|c| c.replace('|', "\\|")).collect();
                result.push_str("| ");
                result.push_str(&escaped.join(" | "));
                result.push_str(" |\n");

                if i == 0 {
                    result.push('|');
                    for _ in 0..max_cols {
                        result.push_str(" --- |");
                    }
                    result.push('\n');
                }
                if result.len() > MAX_EXTRACTED_TEXT_BYTES {
                    return Err(format!(
                        "INPUT_TOO_HEAVY: 表格提取结果超过 {:.1} MB 安全上限。",
                        MAX_EXTRACTED_TEXT_BYTES as f64 / 1_048_576.0,
                    ));
                }
            }
            result.push('\n');
        }
    }

    if result.trim().is_empty() {
        Ok("[Could not extract data from spreadsheet]".to_string())
    } else {
        Ok(result)
    }
}

/// Extract OpenDocument format text (basic).
fn extract_odf_text(archive: &mut zip::ZipArchive<fs::File>) -> Result<String, String> {
    let xml =
        read_zip_file(archive, "content.xml").ok_or_else(|| "No content.xml found".to_string())?;

    let mut result = String::new();
    let mut in_tag = false;

    for ch in xml.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                result.push(' ');
            }
            _ if !in_tag => result.push(ch),
            _ => {}
        }
    }

    let cleaned = decode_xml_entities(&result);
    let lines: Vec<&str> = cleaned
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty())
        .collect();

    if lines.is_empty() {
        Ok("[Could not extract text from this file]".to_string())
    } else {
        Ok(lines.join("\n\n"))
    }
}

#[tauri::command]
pub fn write_file(
    authorized_roots: tauri::State<'_, AuthorizedCaseRoots>,
    path: String,
    contents: String,
) -> Result<(), String> {
    let target = resolve_authorized_path(
        &authorized_roots,
        Path::new(&path),
        AuthorizedPathAccess::Write,
    )?;
    atomic_write_bytes(&target, contents.as_bytes(), false, true)
}

#[tauri::command]
pub fn write_file_bytes(
    authorized_roots: tauri::State<'_, AuthorizedCaseRoots>,
    path: String,
    data: String,
) -> Result<(), String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    let bytes = STANDARD
        .decode(&data)
        .map_err(|e| format!("FILE_IO: Base64 decode error: {}", e))?;
    let target = resolve_authorized_path(
        &authorized_roots,
        Path::new(&path),
        AuthorizedPathAccess::Write,
    )?;
    atomic_write_bytes(&target, &bytes, false, true)
}

#[tauri::command]
pub fn list_directory(
    authorized_roots: tauri::State<'_, AuthorizedCaseRoots>,
    path: String,
) -> Result<Vec<FileNode>, String> {
    let resolved = resolve_authorized_path(
        &authorized_roots,
        Path::new(&path),
        AuthorizedPathAccess::Read,
    )?;
    let p = resolved.as_path();
    if !p.is_dir() {
        return Err(format!("FILE_IO: Path is not a directory: '{}'", path));
    }
    let nodes = build_tree(p, 0, 30)?;
    Ok(nodes)
}

#[tauri::command]
pub fn list_directory_entries(
    authorized_roots: tauri::State<'_, AuthorizedCaseRoots>,
    path: String,
    recursive: Option<bool>,
    max_entries: Option<usize>,
    max_depth: Option<usize>,
) -> Result<DirectoryEntriesResult, String> {
    list_directory_entries_sync(&authorized_roots, path, recursive, max_entries, max_depth)
}

fn list_directory_entries_sync(
    authorized_roots: &AuthorizedCaseRoots,
    path: String,
    recursive: Option<bool>,
    max_entries: Option<usize>,
    max_depth: Option<usize>,
) -> Result<DirectoryEntriesResult, String> {
    let resolved = resolve_authorized_path(
        &authorized_roots,
        Path::new(&path),
        AuthorizedPathAccess::Read,
    )?;
    let p = resolved.as_path();
    if !p.is_dir() {
        return Err(format!("FILE_IO: Path is not a directory: '{}'", path));
    }

    let recursive = recursive.unwrap_or(false);
    let max_entries = max_entries
        .unwrap_or(DIRECTORY_ENTRIES_DEFAULT_MAX)
        .clamp(1, DIRECTORY_ENTRIES_HARD_MAX);
    let max_depth = max_depth.map(|value| value.max(1));
    let mut collector = DirectoryEntryCollector {
        recursive,
        max_entries,
        max_depth,
        nodes: Vec::new(),
        total: 0,
        truncated: false,
        depth_limit_reached: false,
        issues: Vec::new(),
    };
    collector.collect(p, 0)?;

    Ok(DirectoryEntriesResult {
        entries: collector.nodes,
        truncated: collector.truncated,
        total: collector.total,
        depth_limit_reached: collector.depth_limit_reached,
        issues: collector.issues,
    })
}

struct DirectoryEntryCollector {
    recursive: bool,
    max_entries: usize,
    max_depth: Option<usize>,
    nodes: Vec<FileNode>,
    total: usize,
    truncated: bool,
    depth_limit_reached: bool,
    issues: Vec<DirectoryEntryIssue>,
}

impl DirectoryEntryCollector {
    fn collect(&mut self, dir: &Path, depth: usize) -> Result<(), String> {
        if matches!(self.max_depth, Some(max_depth) if depth >= max_depth) {
            self.depth_limit_reached = true;
            self.truncated = true;
            return Ok(());
        }

        let read_dir = match fs::read_dir(dir) {
            Ok(value) => value,
            Err(error) if depth == 0 => {
                return Err(format!(
                    "FILE_IO: Failed to read directory '{}': {}",
                    dir.display(),
                    error
                ));
            }
            Err(error) => {
                self.issues.push(DirectoryEntryIssue {
                    path: normalize_path_string(dir),
                    message: format!("无法读取目录：{}", error),
                });
                return Ok(());
            }
        };
        let mut entries: Vec<_> = read_dir
            .filter_map(|entry| match entry {
                Ok(value) => Some(value),
                Err(error) => {
                    self.issues.push(DirectoryEntryIssue {
                        path: normalize_path_string(dir),
                        message: format!("无法读取目录项：{}", error),
                    });
                    None
                }
            })
            .filter(|entry| {
                entry
                    .file_name()
                    .to_str()
                    .map(|name| !name.starts_with('.'))
                    .unwrap_or(false)
            })
            .collect();

        entries.sort_by(|a, b| {
            let a_is_dir = a.file_type().map(|value| value.is_dir()).unwrap_or(false);
            let b_is_dir = b.file_type().map(|value| value.is_dir()).unwrap_or(false);
            match (a_is_dir, b_is_dir) {
                (true, false) => std::cmp::Ordering::Less,
                (false, true) => std::cmp::Ordering::Greater,
                _ => a.file_name().cmp(&b.file_name()),
            }
        });

        for entry in entries {
            let entry_path = entry.path();
            let file_type = match entry.file_type() {
                Ok(value) => value,
                Err(error) => {
                    self.issues.push(DirectoryEntryIssue {
                        path: normalize_path_string(&entry_path),
                        message: format!("无法读取文件类型：{}", error),
                    });
                    continue;
                }
            };
            let metadata = match fs::symlink_metadata(&entry_path) {
                Ok(value) => value,
                Err(error) => {
                    self.issues.push(DirectoryEntryIssue {
                        path: normalize_path_string(&entry_path),
                        message: format!("无法读取文件元数据：{}", error),
                    });
                    continue;
                }
            };
            if file_type.is_symlink() || is_link_or_reparse(&metadata) {
                continue;
            }
            let name = entry.file_name().to_str().unwrap_or("").to_string();
            let is_dir = file_type.is_dir();
            let size = if is_dir { None } else { Some(metadata.len()) };
            let modified_ns = metadata_modified_ns(&metadata, &entry_path).ok();

            self.total += 1;
            if self.nodes.len() < self.max_entries {
                self.nodes.push(FileNode {
                    name,
                    path: normalize_path_string(&entry_path),
                    is_dir,
                    size,
                    modified_ns,
                    children: None,
                });
            } else {
                self.truncated = true;
            }

            if self.recursive && is_dir {
                if matches!(self.max_depth, Some(max_depth) if depth + 1 >= max_depth) {
                    self.depth_limit_reached = true;
                    self.truncated = true;
                } else {
                    self.collect(&entry_path, depth + 1)?;
                }
            }
        }

        Ok(())
    }
}

#[tauri::command]
pub fn read_text_file_range(
    authorized_roots: tauri::State<'_, AuthorizedCaseRoots>,
    path: String,
    offset: Option<u64>,
    limit: Option<u64>,
) -> Result<TextFileRangeResult, String> {
    let resolved = resolve_authorized_path(
        &authorized_roots,
        Path::new(&path),
        AuthorizedPathAccess::Read,
    )?;
    read_text_file_range_unchecked(normalize_path_string(&resolved), offset, limit)
}

fn read_text_file_range_unchecked(
    path: String,
    offset: Option<u64>,
    limit: Option<u64>,
) -> Result<TextFileRangeResult, String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("FILE_NOT_FOUND: Path does not exist: '{}'", path));
    }
    if !p.is_file() {
        return Err(format!("FILE_IO: Path is not a file: '{}'", path));
    }

    let mut file =
        fs::File::open(p).map_err(|e| format!("FILE_IO: Failed to open file '{}': {}", path, e))?;
    let total_bytes = file
        .metadata()
        .map_err(|e| format!("FILE_IO: Failed to read metadata for '{}': {}", path, e))?
        .len();

    let prefix_len = total_bytes.min(1024) as usize;
    if prefix_len > 0 {
        let mut prefix = vec![0; prefix_len];
        let read = file
            .read(&mut prefix)
            .map_err(|e| format!("FILE_IO: Failed to read file prefix '{}': {}", path, e))?;
        if prefix[..read].contains(&0) {
            return Err(format!("FILE_IO: File appears to be binary: '{}'", path));
        }
    }

    let mut offset = offset.unwrap_or(0).min(total_bytes);
    while offset < total_bytes {
        file.seek(SeekFrom::Start(offset))
            .map_err(|e| format!("FILE_IO: Failed to seek file '{}': {}", path, e))?;
        let mut byte = [0_u8; 1];
        file.read_exact(&mut byte).map_err(|e| {
            format!(
                "FILE_IO: Failed to inspect UTF-8 boundary '{}': {}",
                path, e
            )
        })?;
        if byte[0] & 0xc0 != 0x80 {
            break;
        }
        offset += 1;
    }
    let limit = limit
        .unwrap_or(TEXT_RANGE_DEFAULT_LIMIT)
        .clamp(1, TEXT_RANGE_HARD_LIMIT);
    let readable = (total_bytes - offset).min(limit) as usize;
    let lookahead = usize::from(offset + (readable as u64) < total_bytes);
    let mut buffer = vec![0; readable + lookahead];

    file.seek(SeekFrom::Start(offset))
        .map_err(|e| format!("FILE_IO: Failed to seek file '{}': {}", path, e))?;
    let read = file
        .read(&mut buffer)
        .map_err(|e| format!("FILE_IO: Failed to read file range '{}': {}", path, e))?;
    let mut actual_end = read.min(readable);
    if read > readable && buffer[readable] & 0xc0 == 0x80 {
        while actual_end > 0 && buffer[actual_end] & 0xc0 == 0x80 {
            actual_end -= 1;
        }
    }
    buffer.truncate(actual_end);

    let text = match String::from_utf8(buffer) {
        Ok(text) => text,
        Err(error) => String::from_utf8_lossy(error.as_bytes()).into_owned(),
    };

    Ok(TextFileRangeResult {
        text,
        total_bytes,
        next_offset: offset + actual_end as u64,
    })
}

fn build_tree(dir: &Path, depth: usize, max_depth: usize) -> Result<Vec<FileNode>, String> {
    if depth >= max_depth {
        return Ok(vec![]);
    }

    let mut entries: Vec<_> = fs::read_dir(dir)
        .map_err(|e| {
            format!(
                "FILE_IO: Failed to read directory '{}': {}",
                dir.display(),
                e
            )
        })?
        .filter_map(|entry| entry.ok())
        .filter(|entry| {
            // Skip dotfiles
            entry
                .file_name()
                .to_str()
                .map(|n| !n.starts_with('.'))
                .unwrap_or(false)
        })
        .collect();

    // Sort: directories first, then alphabetical within each group
    entries.sort_by(|a, b| {
        let a_is_dir = a.file_type().map(|value| value.is_dir()).unwrap_or(false);
        let b_is_dir = b.file_type().map(|value| value.is_dir()).unwrap_or(false);
        match (a_is_dir, b_is_dir) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => a.file_name().cmp(&b.file_name()),
        }
    });

    let mut nodes = Vec::new();
    for entry in entries {
        let entry_path = entry.path();
        let file_type = entry.file_type().map_err(|error| {
            format!(
                "FILE_IO: Failed to inspect '{}': {}",
                entry_path.display(),
                error
            )
        })?;
        let metadata = fs::symlink_metadata(&entry_path).map_err(|error| {
            format!(
                "FILE_IO: Failed to inspect '{}': {}",
                entry_path.display(),
                error
            )
        })?;
        if file_type.is_symlink() || is_link_or_reparse(&metadata) {
            continue;
        }
        let name = entry.file_name().to_str().unwrap_or("").to_string();
        let path_str = normalize_path_string(&entry_path);
        let is_dir = file_type.is_dir();
        let size = if is_dir {
            None
        } else {
            entry.metadata().ok().map(|metadata| metadata.len())
        };
        let modified_ns = entry
            .metadata()
            .ok()
            .and_then(|metadata| metadata_modified_ns(&metadata, &entry_path).ok());

        let children = if is_dir {
            let kids = build_tree(&entry_path, depth + 1, max_depth)?;
            if kids.is_empty() {
                None
            } else {
                Some(kids)
            }
        } else {
            None
        };

        nodes.push(FileNode {
            name,
            path: path_str,
            is_dir,
            size,
            modified_ns,
            children,
        });
    }

    Ok(nodes)
}

#[tauri::command]
pub fn copy_file(
    authorized_roots: tauri::State<'_, AuthorizedCaseRoots>,
    source: String,
    destination: String,
) -> Result<(), String> {
    let source_path = resolve_authorized_path(
        &authorized_roots,
        Path::new(&source),
        AuthorizedPathAccess::Read,
    )?;
    if !source_path.is_file() {
        return Err(format!("FILE_IO: 复制源不是普通文件：'{}'", source));
    }
    let destination_path = resolve_authorized_path(
        &authorized_roots,
        Path::new(&destination),
        AuthorizedPathAccess::Write,
    )?;
    let dest = destination_path.as_path();
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("FILE_IO: Failed to create parent dirs: {}", e))?;
    }
    fs::copy(&source_path, &destination_path).map_err(|e| {
        format!(
            "FILE_IO: Failed to copy '{}' to '{}': {}",
            source, destination, e
        )
    })?;
    Ok(())
}

/// Recursively copy a directory, preserving structure.
/// Returns list of copied file paths (destination paths).
#[tauri::command]
pub fn copy_directory(
    authorized_roots: tauri::State<'_, AuthorizedCaseRoots>,
    source: String,
    destination: String,
) -> Result<Vec<String>, String> {
    let canonical_source = resolve_authorized_path(
        &authorized_roots,
        Path::new(&source),
        AuthorizedPathAccess::Read,
    )?;
    let resolved_destination = resolve_authorized_path(
        &authorized_roots,
        Path::new(&destination),
        AuthorizedPathAccess::Write,
    )?;
    let src = canonical_source.as_path();
    let dest = resolved_destination.as_path();

    let source_metadata = fs::symlink_metadata(src)
        .map_err(|error| format!("FILE_IO: Failed to inspect '{}': {}", source, error))?;
    if is_link_or_reparse(&source_metadata) {
        return Err(format!(
            "FILE_IO: 拒绝导入符号链接或 junction 目录：'{}'",
            source
        ));
    }
    if !source_metadata.is_dir() {
        return Err(format!("FILE_IO: '{}' is not a directory", source));
    }
    if dest.exists() {
        return Err(format!("FILE_EXISTS: 目标目录已存在：'{}'", destination));
    }

    if resolved_destination == canonical_source
        || resolved_destination.starts_with(&canonical_source)
        || canonical_source.starts_with(&resolved_destination)
    {
        return Err(format!(
            "FILE_IO: 拒绝复制包含关系目录：source='{}', destination='{}'",
            source, destination
        ));
    }

    let mut copied_files = Vec::new();

    fn copy_recursive(src: &Path, dest: &Path, files: &mut Vec<String>) -> Result<(), String> {
        fs::create_dir_all(dest)
            .map_err(|e| format!("FILE_IO: Failed to create dir '{}': {}", dest.display(), e))?;

        let entries = fs::read_dir(src)
            .map_err(|e| format!("FILE_IO: Failed to read dir '{}': {}", src.display(), e))?;

        for entry in entries {
            let entry = entry.map_err(|e| format!("FILE_IO: Dir entry error: {}", e))?;
            let path = entry.path();
            let name = entry.file_name();
            let dest_path = dest.join(&name);

            // Skip hidden files/dirs
            if name.to_string_lossy().starts_with('.') {
                continue;
            }

            let file_type = entry.file_type().map_err(|error| {
                format!("FILE_IO: Failed to inspect '{}': {}", path.display(), error)
            })?;
            let metadata = fs::symlink_metadata(&path).map_err(|error| {
                format!("FILE_IO: Failed to inspect '{}': {}", path.display(), error)
            })?;
            if file_type.is_symlink() || is_link_or_reparse(&metadata) {
                return Err(format!(
                    "FILE_IO: 拒绝复制符号链接或 junction：'{}'",
                    path.display()
                ));
            }

            if file_type.is_dir() {
                copy_recursive(&path, &dest_path, files)?;
            } else if file_type.is_file() {
                fs::copy(&path, &dest_path)
                    .map_err(|e| format!("FILE_IO: Failed to copy '{}': {}", path.display(), e))?;
                files.push(normalize_path_string(&dest_path));
            }
        }
        Ok(())
    }

    match copy_recursive(src, dest, &mut copied_files) {
        Ok(()) => Ok(copied_files),
        Err(error) => {
            let _ = fs::remove_dir_all(dest);
            Err(error)
        }
    }
}

#[tauri::command]
pub fn delete_file(
    authorized_roots: tauri::State<'_, AuthorizedCaseRoots>,
    path: String,
) -> Result<(), String> {
    delete_file_sync(&authorized_roots, path)
}

fn delete_file_sync(authorized_roots: &AuthorizedCaseRoots, path: String) -> Result<(), String> {
    let resolved = resolve_authorized_path(
        &authorized_roots,
        Path::new(&path),
        AuthorizedPathAccess::Write,
    )?;
    if authorized_roots.is_authorized_root(&resolved)? {
        return Err(format!("PATH_OUT_OF_CASE: 拒绝删除授权根目录：'{}'", path));
    }
    let p = resolved.as_path();
    let metadata = fs::symlink_metadata(p)
        .map_err(|error| format_io_error("Failed to inspect before deleting", p, &error))?;

    if metadata.is_dir() && !metadata.file_type().is_symlink() {
        fs::remove_dir_all(p)
            .map_err(|error| format_io_error("Failed to delete directory", p, &error))?;
        cleanup_global_ocr_cache_for_deleted_path(p, true);
        Ok(())
    } else {
        fs::remove_file(p).map_err(|error| format_io_error("Failed to delete file", p, &error))?;
        cleanup_global_ocr_cache_for_deleted_path(p, false);
        Ok(())
    }
}

#[tauri::command]
pub fn create_directory(
    authorized_roots: tauri::State<'_, AuthorizedCaseRoots>,
    path: String,
) -> Result<(), String> {
    let target = resolve_authorized_path(
        &authorized_roots,
        Path::new(&path),
        AuthorizedPathAccess::Write,
    )?;
    fs::create_dir_all(&target)
        .map_err(|e| format!("FILE_IO: Failed to create directory '{}': {}", path, e))
}
