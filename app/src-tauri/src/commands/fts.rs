use std::collections::HashSet;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{Instant, UNIX_EPOCH};

use ignore::WalkBuilder;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::commands::fs::{
    compute_file_fingerprint, decode_text_file, preprocess_file, FileFingerprint,
};

const CHUNK_SIZE: usize = 1200;
const CHUNK_OVERLAP: usize = 150;
const MAX_RESULTS: usize = 50;
const SCANNED_PDF_TEXT_THRESHOLD: usize = 100;
const DOCUMENT_SIDECAR_PREFIX: &str = "整理 - ";
const DOCUMENT_SIDECAR_HEADER_PREFIX: &str = "> 提取原文";
const FTS_PARSER_SCHEMA_VERSION: u64 = 3;
const OCR_CACHE_SCHEMA_VERSION: u32 = 3;
const LEGACY_OCR_CACHE_SCHEMA_VERSION: u32 = 2;
const OCR_CACHE_EXTRACTOR_VERSION: &str = "oxidize-pdf-4.1.0-maotouying-1";
const SKIP_DIRS: &[&str] = &[
    ".zhenguo",
    ".git",
    "node_modules",
    "target",
    "dist",
    ".cache",
    ".versions",
];
const IMAGE_EXTS: &[&str] = &[
    "png", "jpg", "jpeg", "tif", "tiff", "bmp", "webp", "heic", "heif",
];
const PREPROCESS_EXTS: &[&str] = &["docx", "pptx", "xlsx", "xls", "odt", "ods", "odp"];
const TEXT_EXTS: &[&str] = &[
    "txt", "md", "markdown", "json", "yaml", "yml", "toml", "csv", "tsv", "log", "html", "htm",
    "xml", "css", "scss", "less", "js", "jsx", "ts", "tsx", "mjs", "cjs", "rs", "py", "java", "go",
    "rb", "php", "sh", "bash", "zsh", "ps1", "sql", "vue", "svelte",
];

#[derive(Debug, Serialize)]
pub struct FtsChunkMatch {
    pub file_path: String,
    pub chunk_index: usize,
    pub snippet: String,
    pub rank: f64,
}

#[derive(Debug, Serialize)]
pub struct FtsSearchResult {
    pub matches: Vec<FtsChunkMatch>,
    pub total: usize,
    pub truncated: bool,
}

#[derive(Debug, Serialize)]
pub struct FtsIndexStats {
    pub indexed_files: usize,
    pub skipped_unchanged: usize,
    pub needs_ocr: usize,
    pub failed: usize,
    pub duration_ms: u64,
}

#[derive(Debug, Serialize)]
pub struct FtsIndexStatus {
    pub total_files: usize,
    pub indexed_files: usize,
    pub needs_ocr: usize,
    pub last_indexed: Option<i64>,
}

#[derive(Debug)]
struct FtsFileRecord {
    last_modified: i64,
    status: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FileIndexOutcome {
    Indexed,
    SkippedUnchanged,
    NeedsOcr,
    Failed,
    Ignored,
}

#[tauri::command]
pub async fn fts_index_case(case_path: String) -> Result<FtsIndexStats, String> {
    tauri::async_runtime::spawn_blocking(move || fts_index_case_sync(case_path))
        .await
        .map_err(|error| format!("FILE_IO: 案件全文索引线程失败：{}", error))?
}

fn fts_index_case_sync(case_path: String) -> Result<FtsIndexStats, String> {
    let started_at = Instant::now();
    let case_root = ensure_case_root(&case_path)?;
    let conn = fts_open_or_create_db(&case_root)?;
    let mut seen_files = HashSet::new();
    let mut stats = FtsIndexStats {
        indexed_files: 0,
        skipped_unchanged: 0,
        needs_ocr: 0,
        failed: 0,
        duration_ms: 0,
    };

    let walker = WalkBuilder::new(&case_root)
        .hidden(false)
        .git_ignore(false)
        .git_exclude(false)
        .git_global(false)
        .follow_links(false)
        .filter_entry(|entry| should_include_entry(entry.path()))
        .build();

    for entry in walker {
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

        if is_document_sidecar_path(entry_path) {
            continue;
        }

        let relative_path = relative_path(&case_root, entry_path)?;
        seen_files.insert(relative_path.clone());

        match index_single_file(&conn, entry_path, &relative_path, &case_root, false)? {
            FileIndexOutcome::Indexed => stats.indexed_files += 1,
            FileIndexOutcome::SkippedUnchanged => stats.skipped_unchanged += 1,
            FileIndexOutcome::NeedsOcr => stats.needs_ocr += 1,
            FileIndexOutcome::Failed => stats.failed += 1,
            FileIndexOutcome::Ignored => {}
        }
    }

    prune_deleted_files(&conn, &seen_files)?;
    stats.duration_ms = started_at.elapsed().as_millis() as u64;

    Ok(stats)
}

#[tauri::command]
pub async fn fts_index_file(case_path: String, file_path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || fts_index_file_sync(case_path, file_path))
        .await
        .map_err(|error| format!("FILE_IO: 文件全文索引线程失败：{}", error))?
}

fn fts_index_file_sync(case_path: String, file_path: String) -> Result<(), String> {
    let case_root = ensure_case_root(&case_path)?;
    let conn = fts_open_or_create_db(&case_root)?;
    let original_file = resolve_original_case_file(&case_root, &file_path)?;
    let relative_path = relative_path(&case_root, &original_file)?;

    match index_single_file(&conn, &original_file, &relative_path, &case_root, true)? {
        FileIndexOutcome::Failed => Err(format!(
            "FILE_IO: 索引文件失败：{}",
            normalize_path_string(&original_file)
        )),
        _ => Ok(()),
    }
}

#[tauri::command]
pub fn fts_search(
    case_path: String,
    query: String,
    folder_filter: Option<String>,
    limit: Option<usize>,
) -> Result<FtsSearchResult, String> {
    let case_root = ensure_case_root(&case_path)?;
    let conn = fts_open_or_create_db(&case_root)?;
    let trimmed_query = query.trim();
    if trimmed_query.is_empty() {
        return Err("MISSING_CONFIG: 搜索词不能为空".to_string());
    }

    let search_limit = limit.unwrap_or(MAX_RESULTS).clamp(1, MAX_RESULTS);
    let folder_like = build_folder_like(folder_filter);
    let mut last_error: Option<String> = None;

    for candidate in match_query_candidates(trimmed_query) {
        match execute_search(&conn, &candidate, &folder_like, search_limit) {
            Ok(result) => return Ok(result),
            Err(error) => last_error = Some(error),
        }
    }

    Err(last_error.unwrap_or_else(|| "全文搜索失败".to_string()))
}

#[tauri::command]
pub fn fts_get_index_status(case_path: String) -> Result<FtsIndexStatus, String> {
    let case_root = ensure_case_root(&case_path)?;
    let conn = fts_open_or_create_db(&case_root)?;
    let total_files = query_count(&conn, "SELECT COUNT(*) FROM fts_files", params![])?;
    let indexed_files = query_count(
        &conn,
        "SELECT COUNT(*) FROM fts_files WHERE status = 'indexed'",
        params![],
    )?;
    let needs_ocr = query_count(
        &conn,
        "SELECT COUNT(*) FROM fts_files WHERE status = 'needs_ocr'",
        params![],
    )?;
    let last_indexed = conn
        .query_row(
            "SELECT MAX(last_indexed) FROM fts_files",
            params![],
            |row| row.get(0),
        )
        .map_err(|error| format!("FILE_IO: 获取索引状态失败：{}", error))?;

    Ok(FtsIndexStatus {
        total_files,
        indexed_files,
        needs_ocr,
        last_indexed,
    })
}

fn ensure_case_root(case_path: &str) -> Result<PathBuf, String> {
    let case_root = PathBuf::from(case_path);
    if !case_root.exists() {
        return Err(format!("FILE_IO: 案件路径不存在：{}", case_path));
    }
    if !case_root.is_dir() {
        return Err(format!("FILE_IO: 案件路径不是目录：{}", case_path));
    }
    fs::canonicalize(&case_root).map_err(|error| format!("FILE_IO: 案件路径无法访问：{}", error))
}

fn fts_open_or_create_db(case_root: &Path) -> Result<Connection, String> {
    let metadata_dir = case_root.join(".zhenguo");
    fs::create_dir_all(&metadata_dir)
        .map_err(|error| format!("FILE_IO: 创建案件索引目录失败：{}", error))?;

    let db_path = metadata_dir.join("search.db");
    let conn = Connection::open(&db_path)
        .map_err(|error| format!("FILE_IO: 打开案件索引数据库失败：{}", error))?;

    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;

        CREATE TABLE IF NOT EXISTS fts_files (
            file_path TEXT PRIMARY KEY,
            last_modified INTEGER NOT NULL DEFAULT 0,
            last_indexed INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'indexed',
            chunk_count INTEGER NOT NULL DEFAULT 0
        );

        CREATE VIRTUAL TABLE IF NOT EXISTS fts_content USING fts5(
            file_path UNINDEXED,
            chunk_index UNINDEXED,
            content,
            tokenize = 'unicode61 remove_diacritics 1'
        );
        ",
    )
    .map_err(|error| format!("FILE_IO: 初始化案件索引数据库失败：{}", error))?;

    Ok(conn)
}

fn should_include_entry(path: &Path) -> bool {
    if let Some(name) = path.file_name().and_then(|value| value.to_str()) {
        return !SKIP_DIRS.contains(&name);
    }

    true
}

fn resolve_original_case_file(case_root: &Path, file_path: &str) -> Result<PathBuf, String> {
    let input_path = PathBuf::from(file_path);
    let absolute_input = if input_path.is_absolute() {
        input_path
    } else {
        case_root.join(input_path)
    };

    let absolute_input = fs::canonicalize(&absolute_input)
        .map_err(|error| format!("FILE_IO: 文件不存在或无法访问：{} ({})", file_path, error))?;
    let canonical_case_root = fs::canonicalize(case_root)
        .map_err(|error| format!("FILE_IO: 案件路径无法访问：{}", error))?;

    if !absolute_input.starts_with(&canonical_case_root) {
        return Err("FILE_IO: 文件不在当前案件目录内".to_string());
    }

    let original_file = if is_document_sidecar_path(&absolute_input) {
        derive_original_path_from_sidecar(&absolute_input)
    } else {
        absolute_input
    };

    if !original_file.starts_with(&canonical_case_root) {
        return Err("FILE_IO: 文件不在当前案件目录内".to_string());
    }

    if !original_file.exists() || !original_file.is_file() {
        return Err(format!(
            "FILE_IO: 原始文件不存在：{}",
            normalize_path_string(&original_file)
        ));
    }

    Ok(original_file)
}

fn derive_original_path_from_sidecar(sidecar_path: &Path) -> PathBuf {
    let file_name = sidecar_path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or_default();
    let original_file_name = file_name
        .strip_prefix(DOCUMENT_SIDECAR_PREFIX)
        .and_then(|value| value.strip_suffix(".md"))
        .unwrap_or(file_name);

    sidecar_path.with_file_name(original_file_name)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OcrCacheExtractorMetadata {
    version: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OcrCacheMetadata {
    schema_version: u32,
    source_relative_path: String,
    source_fingerprint: FileFingerprint,
    extractor: OcrCacheExtractorMetadata,
}

fn read_global_ocr_cache(case_root: &Path, relative_path: &str) -> Option<String> {
    let cache_path = case_root
        .join(".zhenguo")
        .join("ocr")
        .join(format!("{}.txt", relative_path));
    let metadata_path = cache_path.with_file_name(format!(
        "{}.meta.json",
        cache_path.file_name()?.to_string_lossy()
    ));
    let metadata: OcrCacheMetadata =
        serde_json::from_str(&fs::read_to_string(metadata_path).ok()?).ok()?;
    let source_path = case_root.join(relative_path);
    if !matches!(
        metadata.schema_version,
        LEGACY_OCR_CACHE_SCHEMA_VERSION | OCR_CACHE_SCHEMA_VERSION
    ) || metadata.source_relative_path.replace('\\', "/") != relative_path.replace('\\', "/")
        || metadata.extractor.version != OCR_CACHE_EXTRACTOR_VERSION
        || metadata.source_fingerprint != compute_file_fingerprint(&source_path).ok()?
    {
        return None;
    }
    match fs::read_to_string(&cache_path) {
        Ok(text) if !text.trim().is_empty() => Some(text),
        _ => None,
    }
}

fn index_single_file(
    conn: &Connection,
    absolute_path: &Path,
    relative_path: &str,
    case_root: &Path,
    force: bool,
) -> Result<FileIndexOutcome, String> {
    let last_modified = file_modified_unix(absolute_path)?;
    if !force {
        if let Some(existing) = get_file_record(conn, relative_path)? {
            if should_skip_existing_record(&existing, last_modified) {
                return Ok(FileIndexOutcome::SkippedUnchanged);
            }
        }
    }

    let ext = extension(absolute_path);
    let absolute_string = normalize_path_string(absolute_path);

    if IMAGE_EXTS.contains(&ext.as_str()) {
        return match index_from_sidecar_or_mark(
            conn,
            absolute_path,
            relative_path,
            last_modified,
            case_root,
        ) {
            Ok(outcome) => Ok(outcome),
            Err(_) => {
                mark_file_status(conn, relative_path, last_modified, "failed", 0)?;
                Ok(FileIndexOutcome::Failed)
            }
        };
    }

    if ext == "pdf" {
        let text = preprocess_file(absolute_string.clone());
        match text {
            Ok(content) => {
                let normalized = sanitize_indexable_text(&content);
                if normalized.chars().count() >= SCANNED_PDF_TEXT_THRESHOLD {
                    replace_file_chunks(
                        conn,
                        relative_path,
                        &normalized,
                        last_modified,
                        "indexed",
                    )?;
                    return Ok(FileIndexOutcome::Indexed);
                }
                return match index_from_sidecar_or_mark(
                    conn,
                    absolute_path,
                    relative_path,
                    last_modified,
                    case_root,
                ) {
                    Ok(outcome) => Ok(outcome),
                    Err(_) => {
                        mark_file_status(conn, relative_path, last_modified, "failed", 0)?;
                        Ok(FileIndexOutcome::Failed)
                    }
                };
            }
            Err(_) => {
                return match index_from_sidecar_or_mark(
                    conn,
                    absolute_path,
                    relative_path,
                    last_modified,
                    case_root,
                ) {
                    Ok(outcome) => Ok(outcome),
                    Err(_) => {
                        mark_file_status(conn, relative_path, last_modified, "failed", 0)?;
                        Ok(FileIndexOutcome::Failed)
                    }
                };
            }
        }
    }

    if PREPROCESS_EXTS.contains(&ext.as_str()) {
        return match preprocess_file(absolute_string) {
            Ok(content) => {
                let normalized = sanitize_indexable_text(&content);
                replace_file_chunks(conn, relative_path, &normalized, last_modified, "indexed")?;
                Ok(FileIndexOutcome::Indexed)
            }
            Err(_error) => {
                mark_file_status(conn, relative_path, last_modified, "failed", 0)?;
                Ok(FileIndexOutcome::Failed)
            }
        };
    }

    if is_text_file(absolute_path, &ext) {
        return match decode_text_file(&normalize_path_string(absolute_path)) {
            Ok(content) => {
                let normalized = sanitize_indexable_text(&content);
                replace_file_chunks(conn, relative_path, &normalized, last_modified, "indexed")?;
                Ok(FileIndexOutcome::Indexed)
            }
            Err(_error) => {
                mark_file_status(conn, relative_path, last_modified, "failed", 0)?;
                Ok(FileIndexOutcome::Failed)
            }
        };
    }

    remove_file_index(conn, relative_path)?;
    Ok(FileIndexOutcome::Ignored)
}

fn should_skip_existing_record(existing: &FtsFileRecord, last_modified: i64) -> bool {
    existing.last_modified == last_modified
        && matches!(existing.status.as_str(), "indexed" | "needs_ocr")
}

fn index_from_sidecar_or_mark(
    conn: &Connection,
    absolute_path: &Path,
    relative_path: &str,
    last_modified: i64,
    case_root: &Path,
) -> Result<FileIndexOutcome, String> {
    if let Some(cached_text) = read_global_ocr_cache(case_root, relative_path) {
        let normalized = sanitize_indexable_text(&cached_text);
        replace_file_chunks(conn, relative_path, &normalized, last_modified, "indexed")?;
        return Ok(FileIndexOutcome::Indexed);
    }

    match read_ocr_sidecar(absolute_path)? {
        Some(content) => {
            replace_file_chunks(conn, relative_path, &content, last_modified, "indexed")?;
            Ok(FileIndexOutcome::Indexed)
        }
        None => {
            remove_file_index(conn, relative_path)?;
            mark_file_status(conn, relative_path, last_modified, "needs_ocr", 0)?;
            Ok(FileIndexOutcome::NeedsOcr)
        }
    }
}

fn read_ocr_sidecar(original_path: &Path) -> Result<Option<String>, String> {
    let sidecar_path = build_sidecar_path(original_path);
    if !sidecar_path.exists() || !sidecar_path.is_file() {
        return Ok(None);
    }

    let content = decode_text_file(&normalize_path_string(&sidecar_path))?;
    let normalized = strip_document_sidecar_header(&content);
    if normalized.is_empty() {
        return Ok(None);
    }

    Ok(Some(normalized))
}

fn build_sidecar_path(original_path: &Path) -> PathBuf {
    let file_name = original_path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or_default();
    original_path.with_file_name(format!("{}{}.md", DOCUMENT_SIDECAR_PREFIX, file_name))
}

fn strip_document_sidecar_header(content: &str) -> String {
    let normalized = sanitize_indexable_text(content);
    if !normalized.starts_with(DOCUMENT_SIDECAR_HEADER_PREFIX) {
        return normalized;
    }

    let without_header = normalized
        .split_once("\n\n")
        .map(|(_, remaining)| remaining.trim().to_string())
        .unwrap_or_default();

    sanitize_indexable_text(&without_header)
}

fn replace_file_chunks(
    conn: &Connection,
    file_path: &str,
    content: &str,
    last_modified: i64,
    status: &str,
) -> Result<(), String> {
    let chunks = chunk_text(content);
    let last_indexed = current_unix_timestamp();

    conn.execute(
        "DELETE FROM fts_content WHERE file_path = ?1",
        params![file_path],
    )
    .map_err(|error| format!("FILE_IO: 清理旧索引失败：{}", error))?;

    for (chunk_index, chunk) in chunks.iter().enumerate() {
        conn.execute(
            "INSERT INTO fts_content (file_path, chunk_index, content) VALUES (?1, ?2, ?3)",
            params![file_path, chunk_index as i64, chunk],
        )
        .map_err(|error| format!("FILE_IO: 写入全文索引失败：{}", error))?;
    }

    conn.execute(
        "
        INSERT INTO fts_files (file_path, last_modified, last_indexed, status, chunk_count)
        VALUES (?1, ?2, ?3, ?4, ?5)
        ON CONFLICT(file_path) DO UPDATE SET
            last_modified = excluded.last_modified,
            last_indexed = excluded.last_indexed,
            status = excluded.status,
            chunk_count = excluded.chunk_count
        ",
        params![
            file_path,
            last_modified,
            last_indexed,
            status,
            chunks.len() as i64
        ],
    )
    .map_err(|error| format!("FILE_IO: 更新索引元数据失败：{}", error))?;

    Ok(())
}

fn mark_file_status(
    conn: &Connection,
    file_path: &str,
    last_modified: i64,
    status: &str,
    chunk_count: usize,
) -> Result<(), String> {
    conn.execute(
        "
        INSERT INTO fts_files (file_path, last_modified, last_indexed, status, chunk_count)
        VALUES (?1, ?2, ?3, ?4, ?5)
        ON CONFLICT(file_path) DO UPDATE SET
            last_modified = excluded.last_modified,
            last_indexed = excluded.last_indexed,
            status = excluded.status,
            chunk_count = excluded.chunk_count
        ",
        params![
            file_path,
            last_modified,
            current_unix_timestamp(),
            status,
            chunk_count as i64
        ],
    )
    .map_err(|error| format!("FILE_IO: 更新索引状态失败：{}", error))?;

    Ok(())
}

fn remove_file_index(conn: &Connection, file_path: &str) -> Result<(), String> {
    conn.execute(
        "DELETE FROM fts_content WHERE file_path = ?1",
        params![file_path],
    )
    .map_err(|error| format!("FILE_IO: 删除全文索引失败：{}", error))?;
    conn.execute(
        "DELETE FROM fts_files WHERE file_path = ?1",
        params![file_path],
    )
    .map_err(|error| format!("FILE_IO: 删除索引元数据失败：{}", error))?;
    Ok(())
}

fn get_file_record(conn: &Connection, file_path: &str) -> Result<Option<FtsFileRecord>, String> {
    conn.query_row(
        "SELECT last_modified, status FROM fts_files WHERE file_path = ?1",
        params![file_path],
        |row| {
            Ok(FtsFileRecord {
                last_modified: row.get(0)?,
                status: row.get(1)?,
            })
        },
    )
    .optional()
    .map_err(|error| format!("FILE_IO: 读取索引元数据失败：{}", error))
}

fn prune_deleted_files(conn: &Connection, seen_files: &HashSet<String>) -> Result<(), String> {
    let mut stmt = conn
        .prepare("SELECT file_path FROM fts_files")
        .map_err(|error| format!("FILE_IO: 读取索引文件列表失败：{}", error))?;
    let indexed_paths = stmt
        .query_map(params![], |row| row.get::<_, String>(0))
        .map_err(|error| format!("FILE_IO: 读取索引文件列表失败：{}", error))?;

    for file_path in indexed_paths {
        let file_path =
            file_path.map_err(|error| format!("FILE_IO: 读取索引文件记录失败：{}", error))?;
        if !seen_files.contains(&file_path) {
            remove_file_index(conn, &file_path)?;
        }
    }

    Ok(())
}

fn execute_search(
    conn: &Connection,
    query: &str,
    folder_like: &str,
    limit: usize,
) -> Result<FtsSearchResult, String> {
    let total = query_count(
        conn,
        "SELECT COUNT(*) FROM fts_content WHERE fts_content MATCH ?1 AND file_path LIKE ?2",
        params![query, folder_like],
    )?;

    let mut stmt = conn
        .prepare(
            "
            SELECT
                file_path,
                chunk_index,
                snippet(fts_content, 2, '**', '**', '…', 12) AS snippet,
                bm25(fts_content) AS rank
            FROM fts_content
            WHERE fts_content MATCH ?1 AND file_path LIKE ?2
            ORDER BY rank
            LIMIT ?3
            ",
        )
        .map_err(|error| format!("FILE_IO: 准备全文搜索语句失败：{}", error))?;

    let mut rows = stmt
        .query(params![query, folder_like, limit as i64])
        .map_err(|error| format!("FILE_IO: 执行全文搜索失败：{}", error))?;
    let mut matches = Vec::new();

    while let Some(row) = rows
        .next()
        .map_err(|error| format!("FILE_IO: 读取全文搜索结果失败：{}", error))?
    {
        matches.push(FtsChunkMatch {
            file_path: row
                .get::<_, String>(0)
                .map_err(|error| format!("FILE_IO: 读取搜索结果文件路径失败：{}", error))?,
            chunk_index: row
                .get::<_, i64>(1)
                .map(|value| value.max(0) as usize)
                .map_err(|error| format!("FILE_IO: 读取搜索结果位置失败：{}", error))?,
            snippet: row
                .get::<_, String>(2)
                .map_err(|error| format!("FILE_IO: 读取搜索结果摘要失败：{}", error))?,
            rank: row
                .get::<_, f64>(3)
                .map_err(|error| format!("FILE_IO: 读取搜索结果分值失败：{}", error))?,
        });
    }

    Ok(FtsSearchResult {
        truncated: total > matches.len(),
        total,
        matches,
    })
}

fn build_folder_like(folder_filter: Option<String>) -> String {
    folder_filter
        .map(|value| normalize_relative_filter(&value))
        .filter(|value| !value.is_empty())
        .map(|value| format!("{}%", value))
        .unwrap_or_else(|| "%".to_string())
}

fn normalize_relative_filter(input: &str) -> String {
    input
        .replace('\\', "/")
        .trim()
        .trim_start_matches('/')
        .to_string()
}

fn match_query_candidates(query: &str) -> Vec<String> {
    let trimmed = query.trim();
    let quoted = format!("\"{}\"", trimmed.replace('"', "\"\""));

    if quoted == trimmed {
        vec![trimmed.to_string()]
    } else {
        vec![trimmed.to_string(), quoted]
    }
}

fn query_count<P>(conn: &Connection, sql: &str, params: P) -> Result<usize, String>
where
    P: rusqlite::Params,
{
    conn.query_row(sql, params, |row| row.get::<_, i64>(0))
        .map(|value| value.max(0) as usize)
        .map_err(|error| format!("FILE_IO: 执行统计查询失败：{}", error))
}

fn chunk_text(content: &str) -> Vec<String> {
    let chars: Vec<char> = content.chars().collect();
    if chars.is_empty() {
        return Vec::new();
    }

    let mut chunks = Vec::new();
    let step = CHUNK_SIZE.saturating_sub(CHUNK_OVERLAP).max(1);
    let mut start = 0usize;

    while start < chars.len() {
        let end = (start + CHUNK_SIZE).min(chars.len());
        let chunk: String = chars[start..end].iter().collect();
        let trimmed = chunk.trim();
        if !trimmed.is_empty() {
            chunks.push(trimmed.to_string());
        }
        if end >= chars.len() {
            break;
        }
        start += step;
    }

    chunks
}

fn sanitize_indexable_text(content: &str) -> String {
    content
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .split('\n')
        .map(|line| line.trim_end())
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string()
}

fn is_text_file(path: &Path, ext: &str) -> bool {
    TEXT_EXTS.contains(&ext) || is_probably_text_file(path)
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

fn is_document_sidecar_path(path: &Path) -> bool {
    path.file_name()
        .and_then(|value| value.to_str())
        .map(|value| value.starts_with(DOCUMENT_SIDECAR_PREFIX) && value.ends_with(".md"))
        .unwrap_or(false)
}

fn relative_path(case_root: &Path, file_path: &Path) -> Result<String, String> {
    file_path
        .strip_prefix(case_root)
        .map(normalize_path_string)
        .map_err(|error| format!("FILE_IO: 计算相对路径失败：{}", error))
}

fn normalize_path_string(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_lowercase()
}

fn file_modified_unix(path: &Path) -> Result<i64, String> {
    let metadata =
        fs::metadata(path).map_err(|error| format!("FILE_IO: 读取文件信息失败：{}", error))?;
    let modified = metadata
        .modified()
        .map_err(|error| format!("FILE_IO: 读取文件修改时间失败：{}", error))?;
    let modified_ns = modified
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .map_err(|error| format!("FILE_IO: 解析文件修改时间失败：{}", error))?;
    Ok(file_version_key(
        modified_ns,
        metadata.len(),
        FTS_PARSER_SCHEMA_VERSION,
    ))
}

fn file_version_key(modified_ns: u128, size_bytes: u64, parser_schema: u64) -> i64 {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    modified_ns.hash(&mut hasher);
    size_bytes.hash(&mut hasher);
    parser_schema.hash(&mut hasher);
    (hasher.finish() & i64::MAX as u64) as i64
}

fn current_unix_timestamp() -> i64 {
    std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(status: &str, last_modified: i64) -> FtsFileRecord {
        FtsFileRecord {
            last_modified,
            status: status.to_string(),
        }
    }

    #[test]
    fn skips_unchanged_terminal_index_statuses() {
        for status in ["indexed", "needs_ocr"] {
            assert!(should_skip_existing_record(&record(status, 42), 42));
        }
        assert!(!should_skip_existing_record(&record("failed", 42), 42));
    }

    #[test]
    fn reindexes_stale_or_unknown_statuses() {
        assert!(!should_skip_existing_record(&record("indexed", 41), 42));
        assert!(!should_skip_existing_record(&record("running", 42), 42));
    }

    #[test]
    fn file_version_key_tracks_nanoseconds_size_and_parser_schema() {
        let baseline = file_version_key(1_000_000_001, 10, 2);

        assert_ne!(baseline, file_version_key(1_000_000_002, 10, 2));
        assert_ne!(baseline, file_version_key(1_000_000_001, 11, 2));
        assert_ne!(baseline, file_version_key(1_000_000_001, 10, 3));
    }
}
