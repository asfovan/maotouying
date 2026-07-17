use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use oxidize_pdf::operations::{ExtractImagesOptions, ImageExtractor, ImagePreprocessingOptions};
use oxidize_pdf::parser::{PdfDocument, PdfReader};
use oxidize_pdf::pipeline::{
    HybridChunkConfig, HybridChunker, MergePolicy, PartitionConfig, Partitioner,
};
use oxidize_pdf::text::{ExtractionOptions, TextExtractor};
use oxidize_pdf::{Document, Image, Page};
use regex::Regex;
use serde::{Deserialize, Serialize};
use tempfile::tempdir;

use crate::commands::fs::atomic_write_bytes;

pub const PDF_PROCESSOR_VERSION: &str = "oxidize-pdf-4.1.0-maotouying-1";
pub const PDF_PAGE_BATCH_SIZE: usize = 32;
const PDF_PAGE_TEXT_MAX_BYTES: usize = 1024 * 1024;
const OCR_BATCH_TARGET_BYTES: u64 = 9 * 1024 * 1024;
pub const OCR_BATCH_HARD_MAX_BYTES: usize = 12 * 1024 * 1024;
const OCR_BATCH_MAX_PAGES: usize = 32;
const CHECKPOINT_SCHEMA_VERSION: u32 = 2;
const LEGACY_CHECKPOINT_SCHEMA_VERSION: u32 = 1;
const OCR_PAGE_HEADER_HEIGHT: f64 = 20.0;
const PORTRAIT_PAGE_WIDTH: f64 = 612.0;
const PORTRAIT_PAGE_HEIGHT: f64 = 792.0;

#[derive(Debug, Clone)]
pub struct NativePdfPage {
    pub page_number: u32,
    pub text: String,
    pub usable: bool,
    pub truncated: bool,
}

#[derive(Debug)]
pub struct PdfOcrBatch {
    pub pages: Vec<u32>,
    pub bytes: Vec<u8>,
}

#[derive(Debug)]
pub struct PdfOcrBatchBuildResult {
    pub batches: Vec<PdfOcrBatch>,
    pub skipped_pages: Vec<(u32, String)>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PdfPageTextSource {
    Native,
    Ocr,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfPageCheckpoint {
    pub text: String,
    pub source: PdfPageTextSource,
    #[serde(default)]
    pub ocr_backend: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfProcessingCheckpoint {
    pub schema_version: u32,
    pub processor_version: String,
    pub source_size_bytes: u64,
    pub source_modified_ns: String,
    pub page_count: u32,
    #[serde(default)]
    pub ocr_model: Option<String>,
    #[serde(default)]
    pub pages: BTreeMap<u32, PdfPageCheckpoint>,
}

#[derive(Debug)]
pub struct PdfCheckpointMarkdown {
    pub markdown: String,
    pub processed_pages: usize,
    pub page_count: u32,
}

fn source_version(path: &Path) -> Result<(u64, String), String> {
    let metadata =
        fs::metadata(path).map_err(|error| format!("FILE_IO: 读取 PDF 文件信息失败：{}", error))?;
    let modified_ns = metadata
        .modified()
        .map_err(|error| format!("FILE_IO: 读取 PDF 修改时间失败：{}", error))?
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("FILE_IO: 解析 PDF 修改时间失败：{}", error))?
        .as_nanos()
        .to_string();
    Ok((metadata.len(), modified_ns))
}

fn open_document_strict(path: &Path) -> Result<PdfDocument<fs::File>, String> {
    PdfReader::open_strict(path)
        .map(PdfDocument::new)
        .map_err(|error| format!("FILE_IO: oxidize-pdf 严格解析失败：{}", error))
}

fn open_document_lenient(path: &Path) -> Result<PdfDocument<fs::File>, String> {
    PdfReader::open(path)
        .map(PdfDocument::new)
        .map_err(|error| format!("FILE_IO: oxidize-pdf 兼容解析失败：{}", error))
}

pub fn get_pdf_page_count(path: &Path) -> Result<u32, String> {
    match open_document_strict(path).and_then(|document| {
        document
            .page_count()
            .map_err(|error| format!("FILE_IO: 读取 PDF 页数失败：{}", error))
    }) {
        Ok(count) => Ok(count),
        Err(_) => open_document_lenient(path)?
            .page_count()
            .map_err(|error| format!("FILE_IO: oxidize-pdf 无法读取 PDF 页数：{}", error)),
    }
}

fn extract_native_pages_with_document(
    document: &PdfDocument<fs::File>,
    page_numbers: &[u32],
) -> Result<Vec<NativePdfPage>, String> {
    let mut extractor = TextExtractor::with_options(ExtractionOptions {
        preserve_layout: true,
        reconstruct_paragraphs: true,
        detect_columns: false,
        reorder_columns: false,
        max_extracted_bytes: Some(PDF_PAGE_TEXT_MAX_BYTES),
        ..Default::default()
    });
    let partitioner = Partitioner::new(PartitionConfig {
        detect_tables: true,
        prefer_ruling_tables: false,
        ..Default::default()
    });
    let chunker = HybridChunker::new(HybridChunkConfig {
        max_tokens: 512,
        merge_policy: MergePolicy::SameTypeOnly,
        ..Default::default()
    });
    let mut pages = Vec::with_capacity(page_numbers.len());

    for page_number in page_numbers {
        let page_index = page_number.saturating_sub(1);
        let extracted = extractor
            .extract_from_page(document, page_index)
            .map_err(|error| {
                format!("FILE_IO: 提取 PDF 第 {} 页文字失败：{}", page_number, error)
            })?;
        let parsed_page = document
            .get_page(page_index)
            .map_err(|error| format!("FILE_IO: 读取 PDF 第 {} 页失败：{}", page_number, error))?;
        let elements =
            partitioner.partition_fragments(&extracted.fragments, page_index, parsed_page.height());
        let chunks = chunker.chunk(&elements);
        let structured = chunks
            .iter()
            .map(|chunk| chunk.full_text())
            .filter(|text| !text.trim().is_empty())
            .collect::<Vec<_>>()
            .join("\n\n");
        let text = normalize_page_text(if structured.trim().is_empty() {
            &extracted.text
        } else {
            &structured
        });
        pages.push(NativePdfPage {
            page_number: *page_number,
            usable: is_usable_native_page_text(&text),
            text,
            truncated: extracted.truncated,
        });
    }

    Ok(pages)
}

pub fn extract_native_page_batch(
    path: &Path,
    page_numbers: &[u32],
) -> Result<Vec<NativePdfPage>, String> {
    match open_document_strict(path)
        .and_then(|document| extract_native_pages_with_document(&document, page_numbers))
    {
        Ok(pages) => Ok(pages),
        Err(_) => {
            let document = open_document_lenient(path)?;
            extract_native_pages_with_document(&document, page_numbers)
        }
    }
}

pub fn extract_pdf_native_markdown(path: &Path) -> Result<String, String> {
    let page_count = get_pdf_page_count(path)?;
    let mut output = BTreeMap::new();
    let page_numbers = (1..=page_count).collect::<Vec<_>>();

    for batch in page_numbers.chunks(PDF_PAGE_BATCH_SIZE) {
        for page in extract_native_page_batch(path, batch)? {
            if page.usable {
                output.insert(page.page_number, page.text);
            }
        }
    }

    Ok(render_pdf_markdown(page_count, &output, false))
}

pub fn normalize_page_text(text: &str) -> String {
    text.replace('\0', "")
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .lines()
        .map(str::trim_end)
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string()
}

pub fn is_usable_native_page_text(text: &str) -> bool {
    let lines = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>();
    if lines.is_empty() {
        return false;
    }

    let useful_chars = text
        .chars()
        .filter(|character| character.is_alphanumeric() || is_cjk(*character))
        .count();
    if useful_chars < 32 {
        return false;
    }

    let unique_lines = lines.iter().copied().collect::<HashSet<_>>().len();
    if lines.len() >= 4 && unique_lines <= 3 && unique_lines * 2 <= lines.len() {
        return false;
    }

    let unique_useful_chars = text
        .chars()
        .filter(|character| character.is_alphanumeric() || is_cjk(*character))
        .collect::<HashSet<_>>()
        .len();
    unique_useful_chars >= 12
}

fn is_cjk(character: char) -> bool {
    matches!(
        character as u32,
        0x3400..=0x4DBF
            | 0x4E00..=0x9FFF
            | 0xF900..=0xFAFF
            | 0x20000..=0x2FA1F
    )
}

fn checkpoint_path(case_path: &Path, source_path: &Path) -> Result<PathBuf, String> {
    let canonical_case = fs::canonicalize(case_path)
        .map_err(|error| format!("FILE_IO: 无法访问案件目录：{}", error))?;
    let canonical_source = fs::canonicalize(source_path)
        .map_err(|error| format!("FILE_IO: 无法访问 PDF 文件：{}", error))?;
    let relative = canonical_source
        .strip_prefix(&canonical_case)
        .map_err(|_| {
            "PATH_OUT_OF_CASE: PDF 文件不在当前案件目录内，无法建立大文档检查点。".to_string()
        })?;
    let mut target = canonical_case
        .join(".zhenguo")
        .join("pdf-processing")
        .join(relative);
    let file_name = target
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("document.pdf");
    target.set_file_name(format!("{}.json", file_name));
    Ok(target)
}

pub fn load_pdf_checkpoint(
    case_path: Option<&Path>,
    source_path: &Path,
    page_count: u32,
    accepted_ocr_backends: &[String],
) -> Result<(Option<PathBuf>, PdfProcessingCheckpoint), String> {
    let (source_size_bytes, source_modified_ns) = source_version(source_path)?;
    let target = case_path
        .map(|case_path| checkpoint_path(case_path, source_path))
        .transpose()?;
    let mut checkpoint = target
        .as_ref()
        .and_then(|path| fs::read(path).ok())
        .and_then(|bytes| serde_json::from_slice::<PdfProcessingCheckpoint>(&bytes).ok())
        .filter(|checkpoint| {
            matches!(
                checkpoint.schema_version,
                LEGACY_CHECKPOINT_SCHEMA_VERSION | CHECKPOINT_SCHEMA_VERSION
            ) && checkpoint.processor_version == PDF_PROCESSOR_VERSION
                && checkpoint.source_size_bytes == source_size_bytes
                && checkpoint.source_modified_ns == source_modified_ns
                && checkpoint.page_count == page_count
        })
        .unwrap_or_else(|| PdfProcessingCheckpoint {
            schema_version: CHECKPOINT_SCHEMA_VERSION,
            processor_version: PDF_PROCESSOR_VERSION.to_string(),
            source_size_bytes,
            source_modified_ns,
            page_count,
            ocr_model: None,
            pages: BTreeMap::new(),
        });

    if checkpoint.schema_version == LEGACY_CHECKPOINT_SCHEMA_VERSION {
        let legacy_backend = checkpoint
            .ocr_model
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(|model| format!("glm:{}", model));
        for page in checkpoint.pages.values_mut() {
            if page.source == PdfPageTextSource::Ocr && page.ocr_backend.is_none() {
                page.ocr_backend = legacy_backend.clone();
            }
        }
        checkpoint.schema_version = CHECKPOINT_SCHEMA_VERSION;
        checkpoint.ocr_model = None;
    }
    if !accepted_ocr_backends.is_empty() {
        checkpoint.pages.retain(|_, page| {
            page.source == PdfPageTextSource::Native
                || page
                    .ocr_backend
                    .as_ref()
                    .map(|backend| accepted_ocr_backends.contains(backend))
                    .unwrap_or(false)
        });
    }
    Ok((target, checkpoint))
}

pub fn save_pdf_checkpoint(
    path: Option<&Path>,
    checkpoint: &PdfProcessingCheckpoint,
) -> Result<(), String> {
    let Some(path) = path else {
        return Ok(());
    };
    let bytes = serde_json::to_vec(checkpoint)
        .map_err(|error| format!("FILE_IO: 序列化大 PDF 检查点失败：{}", error))?;
    atomic_write_bytes(path, &bytes, false, false)
}

pub fn read_pdf_checkpoint_markdown(
    case_path: &Path,
    source_path: &Path,
) -> Result<Option<PdfCheckpointMarkdown>, String> {
    let target = checkpoint_path(case_path, source_path)?;
    let bytes = match fs::read(&target) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => {
            return Err(format!(
                "FILE_IO: 读取大 PDF 检查点失败 '{}': {}",
                target.display(),
                error
            ))
        }
    };
    let checkpoint = serde_json::from_slice::<PdfProcessingCheckpoint>(&bytes)
        .map_err(|error| format!("FILE_IO: 解析大 PDF 检查点失败：{}", error))?;
    let (source_size_bytes, source_modified_ns) = source_version(source_path)?;
    let page_count = get_pdf_page_count(source_path)?;
    if !matches!(
        checkpoint.schema_version,
        LEGACY_CHECKPOINT_SCHEMA_VERSION | CHECKPOINT_SCHEMA_VERSION
    ) || checkpoint.processor_version != PDF_PROCESSOR_VERSION
        || checkpoint.source_size_bytes != source_size_bytes
        || checkpoint.source_modified_ns != source_modified_ns
        || checkpoint.page_count != page_count
        || checkpoint.pages.is_empty()
    {
        return Ok(None);
    }
    let pages = checkpoint
        .pages
        .iter()
        .map(|(page_number, page)| (*page_number, page.text.clone()))
        .collect::<BTreeMap<_, _>>();
    Ok(Some(PdfCheckpointMarkdown {
        markdown: render_pdf_markdown(page_count, &pages, false),
        processed_pages: pages.len(),
        page_count,
    }))
}

fn extract_images_with_document(
    document: PdfDocument<fs::File>,
    page_numbers: &[u32],
    output_dir: &Path,
) -> Result<Vec<oxidize_pdf::ExtractedImage>, String> {
    fs::create_dir_all(output_dir)
        .map_err(|error| format!("FILE_IO: 创建 PDF 图片临时目录失败：{}", error))?;
    let options = ExtractImagesOptions {
        output_dir: output_dir.to_path_buf(),
        name_pattern: "page_{page}_image_{index}.{format}".to_string(),
        extract_inline: false,
        min_size: Some(100),
        create_dir: false,
        preprocessing: ImagePreprocessingOptions {
            auto_correct_rotation: false,
            enhance_contrast: false,
            denoise: false,
            upscale_small_images: false,
            upscale_threshold: 0,
            upscale_factor: 1,
            force_grayscale: false,
        },
    };
    let mut extractor = ImageExtractor::new(document, options);
    let mut images = Vec::new();
    for page_number in page_numbers {
        images.extend(
            extractor
                .extract_from_page(page_number.saturating_sub(1) as usize)
                .map_err(|error| {
                    format!(
                        "FILE_IO: 提取 PDF 第 {} 页扫描图失败：{}",
                        page_number, error
                    )
                })?,
        );
    }
    Ok(images)
}

fn extract_page_images(
    source_path: &Path,
    page_numbers: &[u32],
    output_dir: &Path,
) -> Result<Vec<oxidize_pdf::ExtractedImage>, String> {
    match open_document_strict(source_path)
        .and_then(|document| extract_images_with_document(document, page_numbers, output_dir))
    {
        Ok(images) => Ok(images),
        Err(_) => {
            let document = open_document_lenient(source_path)?;
            extract_images_with_document(document, page_numbers, output_dir)
        }
    }
}

fn select_primary_images<'a>(
    images: &'a [oxidize_pdf::ExtractedImage],
    page_numbers: &[u32],
) -> (
    BTreeMap<u32, &'a oxidize_pdf::ExtractedImage>,
    Vec<(u32, String)>,
) {
    let mut selected = BTreeMap::new();
    let mut skipped = Vec::new();
    for page_number in page_numbers {
        let page_index = page_number.saturating_sub(1) as usize;
        match images
            .iter()
            .filter(|image| image.page_number == page_index)
            .max_by_key(|image| u64::from(image.width) * u64::from(image.height))
        {
            Some(image) => {
                selected.insert(*page_number, image);
            }
            None => skipped.push((*page_number, "未找到可提交 OCR 的页面扫描图。".to_string())),
        }
    }
    (selected, skipped)
}

fn group_ocr_pages(selected: &BTreeMap<u32, &oxidize_pdf::ExtractedImage>) -> Vec<Vec<u32>> {
    let mut groups = Vec::new();
    let mut current = Vec::new();
    let mut current_bytes = 0_u64;
    for (page_number, image) in selected {
        let image_bytes = fs::metadata(&image.file_path)
            .map(|metadata| metadata.len())
            .unwrap_or(0);
        if !current.is_empty()
            && (current.len() >= OCR_BATCH_MAX_PAGES
                || current_bytes.saturating_add(image_bytes) > OCR_BATCH_TARGET_BYTES)
        {
            groups.push(std::mem::take(&mut current));
            current_bytes = 0;
        }
        current.push(*page_number);
        current_bytes = current_bytes.saturating_add(image_bytes);
    }
    if !current.is_empty() {
        groups.push(current);
    }
    groups
}

fn fit_image(image: &Image, width: f64, height: f64) -> (f64, f64, f64, f64) {
    let image_width = f64::from(image.width()).max(1.0);
    let image_height = f64::from(image.height()).max(1.0);
    let scale = (width / image_width).min(height / image_height);
    let target_width = image_width * scale;
    let target_height = image_height * scale;
    (
        (width - target_width) / 2.0,
        (height - target_height) / 2.0,
        target_width,
        target_height,
    )
}

fn build_ocr_pdf_bytes(
    selected: &BTreeMap<u32, &oxidize_pdf::ExtractedImage>,
    pages: &[u32],
) -> Result<Vec<u8>, String> {
    let mut document = Document::new();
    for page_number in pages {
        let extracted = selected
            .get(page_number)
            .ok_or_else(|| format!("FILE_IO: 缺少 PDF 第 {} 页的 OCR 扫描图。", page_number))?;
        let image = Image::from_file(&extracted.file_path).map_err(|error| {
            format!(
                "FILE_IO: 读取 PDF 第 {} 页扫描图失败：{}",
                page_number, error
            )
        })?;
        let landscape = image.width() > image.height();
        let (content_width, content_height) = if landscape {
            (PORTRAIT_PAGE_HEIGHT, PORTRAIT_PAGE_WIDTH)
        } else {
            (PORTRAIT_PAGE_WIDTH, PORTRAIT_PAGE_HEIGHT)
        };
        let mut page = Page::new(content_width, content_height + OCR_PAGE_HEADER_HEIGHT);
        let (x, y, width, height) = fit_image(&image, content_width, content_height);
        page.add_image("scan", image);
        page.draw_image("scan", x, y, width, height)
            .map_err(|error| format!("FILE_IO: 写入 OCR 扫描页失败：{}", error))?;
        page.text()
            .set_font(oxidize_pdf::text::Font::Helvetica, 9.0)
            .at(4.0, content_height + 6.0)
            .write(&format!("MAOTOUYING_PAGE_{:04}", page_number))
            .map_err(|error| format!("FILE_IO: 写入 OCR 页码标记失败：{}", error))?;
        document.add_page(page);
    }
    document
        .to_bytes()
        .map_err(|error| format!("FILE_IO: 生成 OCR 临时 PDF 失败：{}", error))
}

fn build_bounded_ocr_batches(
    selected: &BTreeMap<u32, &oxidize_pdf::ExtractedImage>,
    pages: &[u32],
    output: &mut Vec<PdfOcrBatch>,
) -> Result<(), String> {
    let bytes = build_ocr_pdf_bytes(selected, pages)?;
    if bytes.len() <= OCR_BATCH_HARD_MAX_BYTES {
        output.push(PdfOcrBatch {
            pages: pages.to_vec(),
            bytes,
        });
        return Ok(());
    }
    if pages.len() == 1 {
        return Err(format!(
            "INPUT_TOO_HEAVY: PDF 第 {} 页生成的 OCR 输入为 {:.1} MB，超过 {:.1} MB 上限。",
            pages[0],
            bytes.len() as f64 / 1_048_576.0,
            OCR_BATCH_HARD_MAX_BYTES as f64 / 1_048_576.0,
        ));
    }
    let midpoint = pages.len() / 2;
    build_bounded_ocr_batches(selected, &pages[..midpoint], output)?;
    build_bounded_ocr_batches(selected, &pages[midpoint..], output)
}

pub fn build_pdf_ocr_batches(
    source_path: &Path,
    page_numbers: &[u32],
) -> Result<PdfOcrBatchBuildResult, String> {
    let temp = tempdir().map_err(|error| format!("FILE_IO: 创建 OCR 临时目录失败：{}", error))?;
    let image_dir = temp.path().join("images");
    let images = extract_page_images(source_path, page_numbers, &image_dir)?;
    let (selected, skipped_pages) = select_primary_images(&images, page_numbers);
    let groups = group_ocr_pages(&selected);
    let mut batches = Vec::new();
    for pages in groups {
        build_bounded_ocr_batches(&selected, &pages, &mut batches)?;
    }
    Ok(PdfOcrBatchBuildResult {
        batches,
        skipped_pages,
    })
}

pub fn parse_ocr_batch_markdown(markdown: &str, expected_pages: &[u32]) -> BTreeMap<u32, String> {
    let marker = Regex::new(r"(?i)MAOTOUYING[\s_-]*PAGE[\s_-]*0*(\d{1,6})")
        .expect("static OCR page marker regex");
    let expected = expected_pages.iter().copied().collect::<HashSet<_>>();
    let matches = marker.captures_iter(markdown).collect::<Vec<_>>();
    let mut pages = BTreeMap::new();

    for (index, captures) in matches.iter().enumerate() {
        let Some(page_number) = captures
            .get(1)
            .and_then(|value| value.as_str().parse::<u32>().ok())
        else {
            continue;
        };
        if !expected.contains(&page_number) {
            continue;
        }
        let start = captures.get(0).map(|value| value.end()).unwrap_or(0);
        let end = matches
            .get(index + 1)
            .and_then(|next| next.get(0))
            .map(|value| value.start())
            .unwrap_or(markdown.len());
        let text = normalize_page_text(&markdown[start..end]);
        if !text.is_empty() {
            pages
                .entry(page_number)
                .and_modify(|current: &mut String| {
                    current.push_str("\n\n");
                    current.push_str(&text);
                })
                .or_insert(text);
        }
    }

    if pages.is_empty() && expected_pages.len() == 1 {
        let stripped = marker.replace_all(markdown, "");
        let text = normalize_page_text(&stripped);
        if !text.is_empty() {
            pages.insert(expected_pages[0], text);
        }
    }

    pages
}

pub fn render_pdf_markdown(
    page_count: u32,
    pages: &BTreeMap<u32, String>,
    include_missing_placeholders: bool,
) -> String {
    render_pdf_page_range_markdown(1, page_count, pages, include_missing_placeholders)
}

pub fn render_pdf_page_range_markdown(
    first_page: u32,
    last_page: u32,
    pages: &BTreeMap<u32, String>,
    include_missing_placeholders: bool,
) -> String {
    let mut sections = Vec::new();
    for page_number in first_page..=last_page {
        match pages
            .get(&page_number)
            .map(|text| text.trim())
            .filter(|text| !text.is_empty())
        {
            Some(text) => sections.push(format!("## 第 {} 页\n\n{}", page_number, text)),
            None if include_missing_placeholders => sections.push(format!(
                "## 第 {} 页\n\n（本页尚未提取正文，需要 OCR 或重试。）",
                page_number
            )),
            None => {}
        }
    }
    sections.join("\n\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeated_watermark_is_not_usable_native_text() {
        let text = "成都市青羊区人民法院\n打印时间:2024-09-05\n成都市青羊区人民法院\n打印时间:2024-09-05\n成都市青羊区人民法院\n打印时间:2024-09-05";
        assert!(!is_usable_native_page_text(text));
    }

    #[test]
    fn meaningful_legal_text_is_usable() {
        let text = "民事起诉状\n原告请求依法判令被告支付尚欠款项人民币十万元。\n事实与理由：双方于二〇二四年签订合同，被告逾期未履行付款义务。";
        assert!(is_usable_native_page_text(text));
    }

    #[test]
    fn parses_page_markers_from_ocr_markdown() {
        let parsed = parse_ocr_batch_markdown(
            "MAOTOUYING_PAGE_0001\n第一页正文\n\nMAOTOUYING-PAGE-0002\n第二页正文",
            &[1, 2],
        );
        assert_eq!(parsed.get(&1).map(String::as_str), Some("第一页正文"));
        assert_eq!(parsed.get(&2).map(String::as_str), Some("第二页正文"));
    }

    #[test]
    fn renders_page_aware_markdown() {
        let pages = BTreeMap::from([(2, "正文".to_string())]);
        let markdown = render_pdf_markdown(2, &pages, true);
        assert!(markdown.contains("## 第 1 页"));
        assert!(markdown.contains("## 第 2 页\n\n正文"));
    }
}
