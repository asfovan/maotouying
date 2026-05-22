use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::{Read as IoRead, Seek, SeekFrom};
use std::panic::{self, catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use calamine::{Reader, open_workbook_auto, Data};
use encoding_rs::{GBK, UTF_16BE, UTF_16LE};
use serde::Serialize;

use crate::types::FileNode;

/// Known binary formats that need special extraction
// .xls 由 calamine 的 open_workbook_auto 支持，归入 OFFICE_EXTS 走 extract_spreadsheet。
const OFFICE_EXTS: &[&str] = &["docx", "pptx", "xlsx", "xls", "odt", "ods", "odp"];
const IMAGE_EXTS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "tiff", "tif", "avif", "heic", "heif", "svg",
];
const MEDIA_EXTS: &[&str] = &[
    "mp4", "webm", "mov", "avi", "mkv", "flv", "wmv", "m4v",
    "mp3", "wav", "ogg", "flac", "aac", "m4a", "wma",
];
// 真正缺少解析器的旧版 / 私有格式。提示用户转换为现代格式后再试。
const LEGACY_DOC_EXTS: &[&str] = &["doc", "ppt", "wps", "et", "dps", "pages", "numbers", "key", "epub", "rtf"];
const DIRECTORY_ENTRIES_DEFAULT_MAX: usize = 100;
const DIRECTORY_ENTRIES_HARD_MAX: usize = 500;
const DIRECTORY_ENTRIES_DEFAULT_DEPTH: usize = 1;
const DIRECTORY_ENTRIES_HARD_DEPTH: usize = 8;
const TEXT_RANGE_DEFAULT_LIMIT: u64 = 8192;
const TEXT_RANGE_HARD_LIMIT: u64 = 65536;
static PDF_EXTRACT_PANIC_HOOK_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryEntriesResult {
    pub entries: Vec<FileNode>,
    pub truncated: bool,
    pub total: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextFileRangeResult {
    pub text: String,
    pub total_bytes: u64,
    pub next_offset: u64,
}

#[tauri::command]
pub fn read_file(path: String) -> Result<String, String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("FILE_IO: Path does not exist: '{}'", path));
    }
    if !p.is_file() {
        return Err(format!("FILE_IO: Path is not a file: '{}'", path));
    }
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    // Check cache first for any extractable format
    if let Some(cached) = read_cache(p) {
        return Ok(cached);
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
pub fn read_docx_file_bytes(path: String) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};

    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("FILE_IO: Path does not exist: '{}'", path));
    }
    if !p.is_file() {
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

    fs::read(&path)
        .map(|bytes| STANDARD.encode(bytes))
        .map_err(|e| format!("FILE_IO: Failed to read DOCX '{}': {}", path, e))
}

pub(crate) fn decode_text_file(path: &str) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|e| format!("FILE_IO: Failed to read file '{}': {}", path, e))?;

    if bytes.is_empty() {
        return Ok(String::new());
    }

    if let Ok(content) = String::from_utf8(bytes.clone()) {
        return Ok(content);
    }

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
pub fn preprocess_file(path: String) -> Result<String, String> {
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
        "ppt" => "请用 PowerPoint 或 WPS 将文件「另存为 .pptx」后再试。",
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
pub fn canonicalize_path(path: String) -> Result<String, String> {
    fs::canonicalize(&path)
        .map(|resolved| normalize_canonical_path(&resolved))
        .map_err(|e| format!("FILE_IO: Failed to canonicalize '{}': {}", path, e))
}

fn normalize_canonical_path(path: &Path) -> String {
    let raw = path.to_string_lossy();

    #[cfg(windows)]
    {
        let normalized = raw.replace('\\', "/");

        if let Some(stripped) = normalized.strip_prefix("//?/UNC/") {
            return format!("//{}", stripped);
        }

        if let Some(stripped) = normalized.strip_prefix("//?/") {
            return stripped.to_string();
        }

        return normalized;
    }

    #[cfg(not(windows))]
    {
        raw.replace('\\', "/")
    }
}

fn cache_root_dir() -> PathBuf {
    dirs::cache_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("zhenguo")
        .join("preprocessed")
}

fn cache_key_for(original: &Path) -> String {
    let resolved = fs::canonicalize(original).unwrap_or_else(|_| original.to_path_buf());
    let normalized = normalize_canonical_path(&resolved);
    let mut hasher = DefaultHasher::new();
    normalized.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

fn cache_path_for(original: &Path) -> PathBuf {
    let file_name = original
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .replace(['/', '\\', ':'], "_");

    cache_root_dir().join(format!("{}-{}.txt", cache_key_for(original), file_name))
}

fn is_global_ocr_supported_path(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .map(|ext| {
            matches!(
                ext.as_str(),
                "pdf" | "docx" | "doc" | "xlsx" | "xls" | "jpg" | "jpeg" | "png"
            )
        })
        .unwrap_or(false)
}

fn find_case_root(path: &Path) -> Option<PathBuf> {
    let start = if path.is_dir() {
        path
    } else {
        path.parent()?
    };

    start
        .ancestors()
        .find(|ancestor| ancestor.join(".zhenguo").join("case.json").is_file())
        .map(Path::to_path_buf)
}

fn case_relative_path(case_root: &Path, target_path: &Path) -> Option<String> {
    let relative = target_path.strip_prefix(case_root).ok()?;
    if relative.as_os_str().is_empty() {
        return None;
    }

    let first_component = relative.components().next()?.as_os_str().to_string_lossy();
    if first_component == ".zhenguo" {
        return None;
    }

    Some(relative.to_string_lossy().replace('\\', "/"))
}

fn build_global_ocr_cache_path_for_target(case_root: &Path, target_path: &Path) -> Option<PathBuf> {
    let relative = case_relative_path(case_root, target_path)?;
    Some(case_root.join(".zhenguo").join("ocr").join(format!("{relative}.txt")))
}

fn build_global_ocr_cache_dir_for_target(case_root: &Path, target_path: &Path) -> Option<PathBuf> {
    let relative = case_relative_path(case_root, target_path)?;
    Some(case_root.join(".zhenguo").join("ocr").join(relative))
}

fn cleanup_global_ocr_cache_for_deleted_path(target_path: &Path, deleted_dir: bool) {
    let Some(case_root) = find_case_root(target_path) else {
        return;
    };

    if deleted_dir {
        if let Some(cache_dir) = build_global_ocr_cache_dir_for_target(&case_root, target_path) {
            let _ = fs::remove_dir_all(cache_dir);
        }
        return;
    }

    if !is_global_ocr_supported_path(target_path) {
        return;
    }

    if let Some(cache_path) = build_global_ocr_cache_path_for_target(&case_root, target_path) {
        let _ = fs::remove_file(cache_path);
    }
}

fn read_cache(original: &Path) -> Option<String> {
    let cache_path = cache_path_for(original);
    let original_modified = fs::metadata(original).ok()?.modified().ok()?;
    let cache_modified = fs::metadata(&cache_path).ok()?.modified().ok()?;
    if cache_modified >= original_modified {
        fs::read_to_string(&cache_path).ok()
    } else {
        None
    }
}

fn write_cache(original: &Path, text: &str) -> Result<(), String> {
    let cache_path = cache_path_for(original);
    if let Some(parent) = cache_path.parent() {
        fs::create_dir_all(parent).ok();
    }
    fs::write(&cache_path, text)
        .map_err(|e| format!("FILE_IO: Failed to write cache: {}", e))
}

#[cfg(test)]
mod tests {
    use super::*;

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
}

fn extract_pdf_text(path: &str) -> Result<String, String> {
    let bytes =
        fs::read(path).map_err(|e| format!("FILE_IO: Failed to read PDF '{}': {}", path, e))?;
    match extract_pdf_text_from_mem(&bytes) {
        Ok(result) => result
            .map_err(|e| format!("FILE_IO: Failed to extract text from PDF '{}': {}", path, e)),
        Err(payload) => Err(format!(
            "FILE_IO: Failed to extract text from PDF '{}': {}",
            path,
            panic_payload_message(payload)
        )),
    }
}

fn extract_pdf_text_from_mem(
    bytes: &[u8],
) -> Result<Result<String, pdf_extract::OutputError>, Box<dyn std::any::Any + Send>> {
    let _guard = PDF_EXTRACT_PANIC_HOOK_LOCK.lock().map_err(|_| {
        Box::new("PDF parser panic hook lock poisoned".to_string()) as Box<dyn std::any::Any + Send>
    })?;
    let previous_hook = panic::take_hook();
    panic::set_hook(Box::new(|_| {}));
    let result = catch_unwind(AssertUnwindSafe(|| pdf_extract::extract_text_from_mem(bytes)));
    panic::set_hook(previous_hook);
    result
}

fn panic_payload_message(payload: Box<dyn std::any::Any + Send>) -> String {
    if let Some(message) = payload.downcast_ref::<&str>() {
        return (*message).to_string();
    }
    if let Some(message) = payload.downcast_ref::<String>() {
        return message.clone();
    }
    "PDF parser panicked".to_string()
}

/// Extract text from Office Open XML formats, converting to Markdown.
fn extract_office_text(path: &str, ext: &str) -> Result<String, String> {
    // Spreadsheets: use calamine (supports xlsx, xls, ods)
    if matches!(ext, "xlsx" | "xls" | "ods") {
        return extract_spreadsheet(path);
    }

    // DOCX: prefer docx-rs, then fall back to ZIP/XML extraction for incompatible files.
    if ext == "docx" {
        return match extract_docx_with_library(path) {
            Ok(markdown) => Ok(markdown),
            Err(primary_error) => {
                let file = fs::File::open(path)
                    .map_err(|e| format!("FILE_IO: Failed to open DOCX '{}' for fallback extraction: {}", path, e))?;
                let mut archive = zip::ZipArchive::new(file)
                    .map_err(|e| format!("FILE_IO: Failed to read DOCX ZIP archive '{}': {}", path, e))?;
                extract_docx_markdown(&mut archive).map_err(|fallback_error| {
                    format!(
                        "DOCX parsing failed: {}; fallback XML extraction also failed: {}",
                        primary_error, fallback_error
                    )
                })
            }
        };
    }

    // PPTX and ODF: use ZIP-based parsing
    let file = fs::File::open(path)
        .map_err(|e| format!("FILE_IO: Failed to open '{}': {}", path, e))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| format!("FILE_IO: Failed to read ZIP archive '{}': {}", path, e))?;

    match ext {
        "pptx" => extract_pptx_markdown(&mut archive),
        "odt" | "odp" => extract_odf_text(&mut archive),
        _ => Ok("[Unsupported format]".to_string()),
    }
}

/// Extract DOCX using docx-rs library for proper structural parsing.
fn extract_docx_with_library(path: &str) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|e| format!("FILE_IO: Failed to read DOCX '{}': {}", path, e))?;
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
                if text.is_empty() { continue; }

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
                            for _ in 0..max_cols { result.push_str(" --- |"); }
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
    let mut file = archive.by_name(name).ok()?;
    let mut content = String::new();
    file.read_to_string(&mut content).ok()?;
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
            if is_closing { i += 1; }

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
            if i < len { i += 1; }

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
                    if tag_content.contains("ListParagraph") || tag_content.contains("listParagraph") {
                        in_list_item = true;
                    }
                }
                "w:b" if !is_closing && !tag_content.contains("w:val=\"0\"") && !tag_content.contains("w:val=\"false\"") => {
                    is_bold = true;
                }
                "w:i" if !is_closing && !tag_content.contains("w:val=\"0\"") && !tag_content.contains("w:val=\"false\"") => {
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
                "w:tr" if is_closing => {
                    if !table_row.is_empty() {
                        result.push_str("| ");
                        result.push_str(&table_row.join(" | "));
                        result.push_str(" |\n");
                        if is_first_table_row {
                            result.push_str("|");
                            for _ in &table_row {
                                result.push_str(" --- |");
                            }
                            result.push('\n');
                            is_first_table_row = false;
                        }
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
        let num_a = a.trim_start_matches("ppt/slides/slide").trim_end_matches(".xml").parse::<u32>().unwrap_or(0);
        let num_b = b.trim_start_matches("ppt/slides/slide").trim_end_matches(".xml").parse::<u32>().unwrap_or(0);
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

    for sheet_name in &sheet_names {
        if let Ok(range) = workbook.worksheet_range(sheet_name) {
            if range.is_empty() { continue; }

            if sheet_names.len() > 1 {
                result.push_str(&format!("## {}\n\n", sheet_name));
            }

            let mut rows: Vec<Vec<String>> = Vec::new();
            let mut max_cols = 0;

            for row in range.rows() {
                let cells: Vec<String> = row.iter().map(|cell| {
                    match cell {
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
                    }
                }).collect();
                if cells.len() > max_cols { max_cols = cells.len(); }
                rows.push(cells);
            }

            // Skip empty sheets
            if rows.is_empty() || max_cols == 0 { continue; }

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
                    for _ in 0..max_cols { result.push_str(" --- |"); }
                    result.push('\n');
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
    let xml = read_zip_file(archive, "content.xml")
        .ok_or_else(|| "No content.xml found".to_string())?;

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
    let lines: Vec<&str> = cleaned.lines().map(|l| l.trim()).filter(|l| !l.is_empty()).collect();

    if lines.is_empty() {
        Ok("[Could not extract text from this file]".to_string())
    } else {
        Ok(lines.join("\n\n"))
    }
}

#[tauri::command]
pub fn write_file(path: String, contents: String) -> Result<(), String> {
    let p = Path::new(&path);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("FILE_IO: Failed to create parent dirs for '{}': {}", path, e))?;
    }
    fs::write(&path, contents).map_err(|e| format!("FILE_IO: Failed to write file '{}': {}", path, e))
}

#[tauri::command]
pub fn write_file_bytes(path: String, data: String) -> Result<(), String> {
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    let bytes = STANDARD
        .decode(&data)
        .map_err(|e| format!("FILE_IO: Base64 decode error: {}", e))?;
    let p = Path::new(&path);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("FILE_IO: Failed to create parent dirs for '{}': {}", path, e))?;
    }
    fs::write(&path, bytes).map_err(|e| format!("FILE_IO: Failed to write file '{}': {}", path, e))
}

#[tauri::command]
pub fn list_directory(path: String) -> Result<Vec<FileNode>, String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("FILE_IO: Path does not exist: '{}'", path));
    }
    if !p.is_dir() {
        return Err(format!("FILE_IO: Path is not a directory: '{}'", path));
    }
    let nodes = build_tree(p, 0, 30)?;
    Ok(nodes)
}

#[tauri::command]
pub fn list_directory_entries(
    path: String,
    recursive: Option<bool>,
    max_entries: Option<usize>,
    max_depth: Option<usize>,
) -> Result<DirectoryEntriesResult, String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("FILE_IO: Path does not exist: '{}'", path));
    }
    if !p.is_dir() {
        return Err(format!("FILE_IO: Path is not a directory: '{}'", path));
    }

    let recursive = recursive.unwrap_or(false);
    let max_entries = max_entries
        .unwrap_or(DIRECTORY_ENTRIES_DEFAULT_MAX)
        .clamp(1, DIRECTORY_ENTRIES_HARD_MAX);
    let max_depth = max_depth
        .unwrap_or(DIRECTORY_ENTRIES_DEFAULT_DEPTH)
        .clamp(1, DIRECTORY_ENTRIES_HARD_DEPTH);
    let mut entries = Vec::new();
    let mut total = 0;
    let mut truncated = false;

    collect_directory_entries(
        p,
        0,
        max_depth,
        recursive,
        max_entries,
        &mut entries,
        &mut total,
        &mut truncated,
    )?;

    Ok(DirectoryEntriesResult {
        entries,
        truncated,
        total,
    })
}

fn collect_directory_entries(
    dir: &Path,
    depth: usize,
    max_depth: usize,
    recursive: bool,
    max_entries: usize,
    nodes: &mut Vec<FileNode>,
    total: &mut usize,
    truncated: &mut bool,
) -> Result<(), String> {
    if *truncated || depth >= max_depth {
        return Ok(());
    }

    let mut entries: Vec<_> = fs::read_dir(dir)
        .map_err(|e| format!("FILE_IO: Failed to read directory '{}': {}", dir.display(), e))?
        .filter_map(|entry| entry.ok())
        .filter(|entry| {
            entry
                .file_name()
                .to_str()
                .map(|name| !name.starts_with('.'))
                .unwrap_or(false)
        })
        .collect();

    entries.sort_by(|a, b| {
        let a_is_dir = a.path().is_dir();
        let b_is_dir = b.path().is_dir();
        match (a_is_dir, b_is_dir) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => a.file_name().cmp(&b.file_name()),
        }
    });

    for entry in entries {
        if *truncated {
            break;
        }

        let entry_path = entry.path();
        let name = entry
            .file_name()
            .to_str()
            .unwrap_or("")
            .to_string();
        let is_dir = entry_path.is_dir();
        let size = if is_dir {
            None
        } else {
            entry.metadata().ok().map(|metadata| metadata.len())
        };

        *total += 1;
        if nodes.len() >= max_entries {
            *truncated = true;
            break;
        }

        nodes.push(FileNode {
            name,
            path: entry_path.to_string_lossy().to_string(),
            is_dir,
            size,
            children: None,
        });

        if recursive && is_dir {
            collect_directory_entries(
                &entry_path,
                depth + 1,
                max_depth,
                recursive,
                max_entries,
                nodes,
                total,
                truncated,
            )?;
        }
    }

    Ok(())
}

#[tauri::command]
pub fn read_text_file_range(
    path: String,
    offset: Option<u64>,
    limit: Option<u64>,
) -> Result<TextFileRangeResult, String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("FILE_IO: Path does not exist: '{}'", path));
    }
    if !p.is_file() {
        return Err(format!("FILE_IO: Path is not a file: '{}'", path));
    }

    let mut file = fs::File::open(p)
        .map_err(|e| format!("FILE_IO: Failed to open file '{}': {}", path, e))?;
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
        if prefix[..read].iter().any(|byte| *byte == 0) {
            return Err(format!("FILE_IO: File appears to be binary: '{}'", path));
        }
    }

    let offset = offset.unwrap_or(0).min(total_bytes);
    let limit = limit
        .unwrap_or(TEXT_RANGE_DEFAULT_LIMIT)
        .clamp(1, TEXT_RANGE_HARD_LIMIT);
    let readable = (total_bytes - offset).min(limit) as usize;
    let mut buffer = vec![0; readable];

    file.seek(SeekFrom::Start(offset))
        .map_err(|e| format!("FILE_IO: Failed to seek file '{}': {}", path, e))?;
    let read = file
        .read(&mut buffer)
        .map_err(|e| format!("FILE_IO: Failed to read file range '{}': {}", path, e))?;
    buffer.truncate(read);

    Ok(TextFileRangeResult {
        text: String::from_utf8_lossy(&buffer).into_owned(),
        total_bytes,
        next_offset: offset + read as u64,
    })
}

fn build_tree(dir: &Path, depth: usize, max_depth: usize) -> Result<Vec<FileNode>, String> {
    if depth >= max_depth {
        return Ok(vec![]);
    }

    let mut entries: Vec<_> = fs::read_dir(dir)
        .map_err(|e| format!("FILE_IO: Failed to read directory '{}': {}", dir.display(), e))?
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
        let a_is_dir = a.path().is_dir();
        let b_is_dir = b.path().is_dir();
        match (a_is_dir, b_is_dir) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => a.file_name().cmp(&b.file_name()),
        }
    });

    let mut nodes = Vec::new();
    for entry in entries {
        let entry_path = entry.path();
        let name = entry
            .file_name()
            .to_str()
            .unwrap_or("")
            .to_string();
        let path_str = entry_path.to_string_lossy().to_string();
        let is_dir = entry_path.is_dir();
        let size = if is_dir {
            None
        } else {
            entry.metadata().ok().map(|metadata| metadata.len())
        };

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
            children,
        });
    }

    Ok(nodes)
}

#[tauri::command]
pub fn copy_file(source: String, destination: String) -> Result<(), String> {
    let dest = Path::new(&destination);
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("FILE_IO: Failed to create parent dirs: {}", e))?;
    }
    fs::copy(&source, &destination)
        .map_err(|e| format!("FILE_IO: Failed to copy '{}' to '{}': {}", source, destination, e))?;
    Ok(())
}

/// Recursively copy a directory, preserving structure.
/// Returns list of copied file paths (destination paths).
#[tauri::command]
pub fn copy_directory(source: String, destination: String) -> Result<Vec<String>, String> {
    let src = Path::new(&source);
    let dest = Path::new(&destination);

    if !src.is_dir() {
        return Err(format!("FILE_IO: '{}' is not a directory", source));
    }

    let mut copied_files = Vec::new();

    fn copy_recursive(
        src: &Path,
        dest: &Path,
        files: &mut Vec<String>,
    ) -> Result<(), String> {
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

            if path.is_dir() {
                copy_recursive(&path, &dest_path, files)?;
            } else {
                fs::copy(&path, &dest_path).map_err(|e| {
                    format!("FILE_IO: Failed to copy '{}': {}", path.display(), e)
                })?;
                files.push(dest_path.to_string_lossy().to_string());
            }
        }
        Ok(())
    }

    copy_recursive(src, dest, &mut copied_files)?;
    Ok(copied_files)
}

#[tauri::command]
pub fn delete_file(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if p.is_dir() {
        fs::remove_dir_all(&path)
            .map_err(|e| format!("FILE_IO: Failed to delete directory '{}': {}", path, e))?;
        cleanup_global_ocr_cache_for_deleted_path(p, true);
        Ok(())
    } else {
        fs::remove_file(&path)
            .map_err(|e| format!("FILE_IO: Failed to delete file '{}': {}", path, e))?;
        cleanup_global_ocr_cache_for_deleted_path(p, false);
        Ok(())
    }
}

#[tauri::command]
pub fn create_directory(path: String) -> Result<(), String> {
    fs::create_dir_all(&path)
        .map_err(|e| format!("FILE_IO: Failed to create directory '{}': {}", path, e))
}
