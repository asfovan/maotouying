use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use lopdf::Document as LopdfDocument;
use oxidize_pdf::parser::{PdfDocument, PdfReader};
use oxidize_pdf::pipeline::{
    HybridChunkConfig, HybridChunker, MergePolicy, PartitionConfig, Partitioner,
};
use oxidize_pdf::text::{ExtractionOptions, TextExtractor};
use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::commands::fs::atomic_write_bytes;
use crate::commands::path_guard::{
    relative_case_path, resolve_existing_case_path, ExpectedPathKind,
};
use crate::commands::pdf_page_edit::{
    add_pdf_page_labels, PdfPageLabelAlignment, PdfPageLabelPosition,
};

pub const PDF_PROCESSOR_VERSION: &str = "oxidize-pdf-4.1.0-lopdf-0.34.0-maotouying-3";
const PREVIOUS_PDF_PROCESSOR_VERSION: &str = "oxidize-pdf-4.1.0-lopdf-0.34.0-maotouying-2";
pub const PDF_PAGE_BATCH_SIZE: usize = 32;
const PDF_PAGE_TEXT_MAX_BYTES: usize = 1024 * 1024;
pub const OCR_BATCH_HARD_MAX_BYTES: usize = 12 * 1024 * 1024;
// 单个 OCR 临时 PDF 的页数上限；与前端普通聊天 PDF_MAX_PAGE_WINDOW 无关。
const OCR_BATCH_MAX_PAGES: usize = 32;
const CHECKPOINT_SCHEMA_VERSION: u32 = 2;
const LEGACY_CHECKPOINT_SCHEMA_VERSION: u32 = 1;
const OCR_PAGE_HEADER_HEIGHT: f64 = 20.0;
const OCR_PAGE_HEADER_FONT_SIZE: f64 = 9.0;
const OCR_PAGE_HEADER_BASELINE_OFFSET: f64 = 6.0;
const OCR_PAGE_HEADER_LEFT_MARGIN: f64 = 4.0;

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
    pub split_depth: u8,
}

#[derive(Debug)]
pub struct PdfOcrBatchBuildResult {
    pub batches: Vec<PdfOcrBatch>,
    pub skipped_pages: Vec<(u32, String)>,
}

#[derive(Debug, Clone)]
pub struct PreparedPdfOcrWindow {
    page_numbers: Vec<u32>,
    bytes: Vec<u8>,
}

#[derive(Debug)]
pub struct OcrBatchParseResult {
    pub pages: BTreeMap<u32, String>,
    pub detected_markers: Vec<u32>,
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
        let text = select_native_page_text(&structured, &extracted.text);
        pages.push(NativePdfPage {
            page_number: *page_number,
            usable: is_usable_native_page_text(&text),
            text,
            truncated: extracted.truncated,
        });
    }

    Ok(pages)
}

fn normalized_useful_char_count(text: &str) -> usize {
    text.chars()
        .filter(|character| character.is_alphanumeric() || is_cjk(*character))
        .count()
}

fn is_markdown_table_block(block: &str) -> bool {
    block.lines().any(|line| {
        let trimmed = line.trim();
        trimmed.starts_with('|') && trimmed.ends_with('|')
    })
}

fn collapse_consecutive_repeated_blocks(text: &str) -> String {
    let normalized = normalize_page_text(text);
    let blocks = normalized
        .split("\n\n")
        .map(str::trim)
        .filter(|block| !block.is_empty())
        .collect::<Vec<_>>();
    if blocks.len() < 2 {
        return normalized;
    }

    let mut output = Vec::new();
    let mut index = 0;
    while index < blocks.len() {
        let remaining = blocks.len() - index;
        let mut repeated_width = None;
        for width in (1..=remaining / 2).rev() {
            let candidate = &blocks[index..index + width];
            if candidate != &blocks[index + width..index + width * 2] {
                continue;
            }
            let candidate_text = candidate.join("\n\n");
            if normalized_useful_char_count(&candidate_text) < 24
                || candidate.iter().any(|block| is_markdown_table_block(block))
            {
                continue;
            }
            repeated_width = Some(width);
            break;
        }

        if let Some(width) = repeated_width {
            output.extend_from_slice(&blocks[index..index + width]);
            let candidate = &blocks[index..index + width];
            index += width;
            while index + width <= blocks.len()
                && candidate == &blocks[index..index + width]
            {
                index += width;
            }
        } else {
            output.push(blocks[index]);
            index += 1;
        }
    }
    output.join("\n\n")
}

fn select_native_page_text(structured: &str, raw: &str) -> String {
    let structured = normalize_page_text(structured);
    let raw = normalize_page_text(raw);
    if structured.is_empty() {
        return raw;
    }
    if raw.is_empty() {
        return collapse_consecutive_repeated_blocks(&structured);
    }

    let collapsed = collapse_consecutive_repeated_blocks(&structured);
    let structured_chars = normalized_useful_char_count(&structured);
    let collapsed_chars = normalized_useful_char_count(&collapsed);
    let raw_chars = normalized_useful_char_count(&raw);
    let repeated_chars = structured_chars.saturating_sub(collapsed_chars);
    let repeated_ratio = if structured_chars == 0 {
        0.0
    } else {
        repeated_chars as f64 / structured_chars as f64
    };

    // The structured extractor is preferred for tables and paragraphs, but a
    // candidate dominated by duplicated chunks must not inflate downstream
    // completeness checks. Keep the collapsed structured form when it still
    // carries roughly the same amount of useful text as the raw extractor;
    // otherwise fall back to the raw page text.
    if repeated_ratio >= 0.2 && collapsed_chars * 10 < raw_chars * 7 {
        raw
    } else {
        collapsed
    }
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

    let useful_chars = normalized_useful_char_count(text);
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
    let (canonical_case, canonical_source) = resolve_existing_case_path(
        case_path,
        source_path,
        ExpectedPathKind::File,
    )?;
    let relative = relative_case_path(&canonical_case, &canonical_source)?;
    let mut target = canonical_case
        .join(".zhenguo")
        .join("pdf-processing")
        .join(Path::new(&relative));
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
            ) && matches!(
                checkpoint.processor_version.as_str(),
                PDF_PROCESSOR_VERSION | PREVIOUS_PDF_PROCESSOR_VERSION
            )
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
    if checkpoint.processor_version == PREVIOUS_PDF_PROCESSOR_VERSION {
        // Native page normalization changed in processor v3. Preserve paid OCR
        // pages from v2, but force native pages through the corrected parser.
        checkpoint
            .pages
            .retain(|_, page| page.source == PdfPageTextSource::Ocr);
        checkpoint.processor_version = PDF_PROCESSOR_VERSION.to_string();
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
    ) || !matches!(
        checkpoint.processor_version.as_str(),
        PDF_PROCESSOR_VERSION | PREVIOUS_PDF_PROCESSOR_VERSION
    )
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
        .filter(|(_, page)| {
            checkpoint.processor_version == PDF_PROCESSOR_VERSION
                || page.source == PdfPageTextSource::Ocr
        })
        .map(|(page_number, page)| (*page_number, page.text.clone()))
        .collect::<BTreeMap<_, _>>();
    Ok(Some(PdfCheckpointMarkdown {
        markdown: render_pdf_markdown(page_count, &pages, false),
        processed_pages: pages.len(),
        page_count,
    }))
}

fn validate_ocr_pages(pages: &[u32]) -> Result<(), String> {
    if pages.is_empty() {
        return Err("FILE_IO: OCR PDF 批次没有页面。".to_string());
    }
    if pages.windows(2).any(|pair| pair[0] >= pair[1]) {
        return Err("FILE_IO: OCR PDF 页码必须严格递增且不能重复。".to_string());
    }
    Ok(())
}

fn prepare_pdf_ocr_window_with<F>(
    pages: &[u32],
    load_document: F,
) -> Result<PreparedPdfOcrWindow, String>
where
    F: FnOnce() -> Result<LopdfDocument, String>,
{
    validate_ocr_pages(pages)?;
    if pages.len() > OCR_BATCH_MAX_PAGES {
        return Err(format!(
            "FILE_IO: OCR 窗口最多包含 {} 页，实际请求 {} 页。",
            OCR_BATCH_MAX_PAGES,
            pages.len()
        ));
    }

    let mut document = load_document()?;
    let source_pages = document.get_pages();
    let requested = pages.iter().copied().collect::<HashSet<_>>();
    let labels = pages
        .iter()
        .map(|page_number| {
            source_pages
                .get(page_number)
                .copied()
                .map(|page_id| (page_id, format!("MAOTOUYING_PAGE_{:04}", page_number)))
                .ok_or_else(|| {
                    format!(
                        "FILE_IO: OCR 请求包含不存在的 PDF 第 {} 页（文件共 {} 页）。",
                        page_number,
                        source_pages.len()
                    )
                })
        })
        .collect::<Result<Vec<_>, _>>()?;

    add_pdf_page_labels(
        &mut document,
        &labels,
        OCR_PAGE_HEADER_HEIGHT,
        OCR_PAGE_HEADER_FONT_SIZE,
        OCR_PAGE_HEADER_BASELINE_OFFSET,
        PdfPageLabelPosition::Top,
        PdfPageLabelAlignment::Left {
            margin: OCR_PAGE_HEADER_LEFT_MARGIN,
        },
        b"MtyOcrF1",
    )?;
    // Put the same stable boundary token in a second visible page band. OCR
    // providers occasionally omit a single header line; top+bottom carriers
    // keep page attribution deterministic without heuristic remapping.
    add_pdf_page_labels(
        &mut document,
        &labels,
        OCR_PAGE_HEADER_HEIGHT,
        OCR_PAGE_HEADER_FONT_SIZE,
        OCR_PAGE_HEADER_BASELINE_OFFSET,
        PdfPageLabelPosition::Bottom,
        PdfPageLabelAlignment::Center,
        b"MtyOcrF2",
    )?;

    let pages_to_delete = source_pages
        .keys()
        .copied()
        .filter(|page_number| !requested.contains(page_number))
        .collect::<Vec<_>>();
    document.delete_pages(&pages_to_delete);
    document.prune_objects();
    document.renumber_objects();

    let output_page_count = document.get_pages().len();
    if output_page_count != pages.len() {
        return Err(format!(
            "FILE_IO: 生成 OCR PDF 页数不完整，预期 {} 页，实际 {} 页。",
            pages.len(),
            output_page_count
        ));
    }

    let mut bytes = Vec::new();
    document
        .save_to(&mut bytes)
        .map_err(|error| format!("FILE_IO: 生成 OCR 临时 PDF 失败：{}", error))?;
    Ok(PreparedPdfOcrWindow {
        page_numbers: pages.to_vec(),
        bytes,
    })
}

pub fn prepare_pdf_ocr_window(
    source_path: &Path,
    pages: &[u32],
) -> Result<PreparedPdfOcrWindow, String> {
    prepare_pdf_ocr_window_with(pages, || {
        LopdfDocument::load(source_path)
            .map_err(|error| format!("FILE_IO: 读取 OCR 原始 PDF 失败：{}", error))
    })
}

impl PreparedPdfOcrWindow {
    pub fn build_pdf_bytes(&self, pages: &[u32]) -> Result<Vec<u8>, String> {
        validate_ocr_pages(pages)?;
        if pages == self.page_numbers.as_slice() {
            return Ok(self.bytes.clone());
        }

        let requested = pages.iter().copied().collect::<HashSet<_>>();
        if pages
            .iter()
            .any(|page_number| !self.page_numbers.contains(page_number))
        {
            return Err("FILE_IO: OCR 子批次包含窗口外页码。".to_string());
        }

        let mut document = LopdfDocument::load_mem(&self.bytes)
            .map_err(|error| format!("FILE_IO: 读取 OCR 窗口 PDF 失败：{}", error))?;
        let local_pages = document.get_pages();
        if local_pages.len() != self.page_numbers.len() {
            return Err(format!(
                "FILE_IO: OCR 窗口页数不完整，预期 {} 页，实际 {} 页。",
                self.page_numbers.len(),
                local_pages.len()
            ));
        }
        let pages_to_delete = self
            .page_numbers
            .iter()
            .enumerate()
            .filter_map(|(index, original_page)| {
                (!requested.contains(original_page)).then_some(index as u32 + 1)
            })
            .collect::<Vec<_>>();
        document.delete_pages(&pages_to_delete);
        document.prune_objects();
        document.renumber_objects();
        if document.get_pages().len() != pages.len() {
            return Err(format!(
                "FILE_IO: 生成 OCR 子批次页数不完整，预期 {} 页，实际 {} 页。",
                pages.len(),
                document.get_pages().len()
            ));
        }
        let mut bytes = Vec::new();
        document
            .save_to(&mut bytes)
            .map_err(|error| format!("FILE_IO: 生成 OCR 子批次 PDF 失败：{}", error))?;
        Ok(bytes)
    }

    pub fn build_batches(&self) -> Result<PdfOcrBatchBuildResult, String> {
        let mut batches = Vec::new();
        let mut skipped_pages = Vec::new();
        let mut build_bytes = |pages: &[u32]| self.build_pdf_bytes(pages);
        build_bounded_ocr_batches_with(
            &self.page_numbers,
            0,
            &mut batches,
            &mut skipped_pages,
            &mut build_bytes,
        )?;
        Ok(PdfOcrBatchBuildResult {
            batches,
            skipped_pages,
        })
    }
}

fn build_bounded_ocr_batches_with<F>(
    pages: &[u32],
    split_depth: u8,
    output: &mut Vec<PdfOcrBatch>,
    skipped_pages: &mut Vec<(u32, String)>,
    build_bytes: &mut F,
) -> Result<(), String>
where
    F: FnMut(&[u32]) -> Result<Vec<u8>, String>,
{
    let bytes = build_bytes(pages)?;
    if bytes.len() <= OCR_BATCH_HARD_MAX_BYTES {
        output.push(PdfOcrBatch {
            pages: pages.to_vec(),
            bytes,
            split_depth,
        });
        return Ok(());
    }
    if pages.len() == 1 {
        skipped_pages.push((
            pages[0],
            format!(
                "生成的 OCR 输入为 {:.1} MB，超过 {:.1} MB 上限，已跳过",
                bytes.len() as f64 / 1_048_576.0,
                OCR_BATCH_HARD_MAX_BYTES as f64 / 1_048_576.0,
            ),
        ));
        return Ok(());
    }
    let midpoint = pages.len() / 2;
    build_bounded_ocr_batches_with(
        &pages[..midpoint],
        split_depth.saturating_add(1),
        output,
        skipped_pages,
        build_bytes,
    )?;
    build_bounded_ocr_batches_with(
        &pages[midpoint..],
        split_depth.saturating_add(1),
        output,
        skipped_pages,
        build_bytes,
    )
}

#[cfg(test)]
fn build_pdf_ocr_batches(
    source_path: &Path,
    page_numbers: &[u32],
) -> Result<PdfOcrBatchBuildResult, String> {
    validate_ocr_pages(page_numbers)?;
    let mut result = PdfOcrBatchBuildResult {
        batches: Vec::new(),
        skipped_pages: Vec::new(),
    };
    for pages in page_numbers.chunks(OCR_BATCH_MAX_PAGES) {
        let window = prepare_pdf_ocr_window(source_path, pages)?;
        let window_result = window.build_batches()?;
        result.batches.extend(window_result.batches);
        result.skipped_pages.extend(window_result.skipped_pages);
    }
    Ok(result)
}

pub fn parse_ocr_batch_markdown_with_diagnostics(
    markdown: &str,
    expected_pages: &[u32],
) -> OcrBatchParseResult {
    let marker = Regex::new(r"(?i)MAOTOUYING[\s_-]*PAGE[\s_-]*0*(\d{1,6})")
        .expect("static OCR page marker regex");
    let expected = expected_pages.iter().copied().collect::<HashSet<_>>();
    let matches = marker.captures_iter(markdown).collect::<Vec<_>>();
    let mut detected_markers = matches
        .iter()
        .filter_map(|captures| {
            captures
                .get(1)
                .and_then(|value| value.as_str().parse::<u32>().ok())
        })
        .collect::<Vec<_>>();
    detected_markers.sort_unstable();
    detected_markers.dedup();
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

    OcrBatchParseResult {
        pages,
        detected_markers,
    }
}

pub fn parse_ocr_batch_markdown(markdown: &str, expected_pages: &[u32]) -> BTreeMap<u32, String> {
    parse_ocr_batch_markdown_with_diagnostics(markdown, expected_pages).pages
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
    use lopdf::{dictionary, Dictionary, Object, Stream};
    use std::cell::Cell;
    use tempfile::tempdir;

    fn write_ccitt_group4_fixture(path: &Path) -> Vec<Vec<u8>> {
        let mut document = LopdfDocument::with_version("1.4");
        let pages_id = document.new_object_id();
        let mut page_ids = Vec::new();
        let mut source_streams = Vec::new();

        for page_number in 1..=3_u8 {
            let ccitt_bytes = vec![0x20 + page_number; 24 + usize::from(page_number)];
            source_streams.push(ccitt_bytes.clone());
            let image_id = document.add_object(Stream::new(
                dictionary! {
                    "Type" => "XObject",
                    "Subtype" => "Image",
                    "Width" => 16,
                    "Height" => 16,
                    "ColorSpace" => "DeviceGray",
                    "BitsPerComponent" => 1,
                    "Filter" => "CCITTFaxDecode",
                    "DecodeParms" => Object::Dictionary(dictionary! {
                        "K" => -1,
                        "Columns" => 16,
                        "Rows" => 16,
                        "BlackIs1" => false,
                    }),
                },
                ccitt_bytes,
            ));
            let content_id = document.add_object(Stream::new(
                dictionary! {},
                b"q 16 0 0 16 0 0 cm /Im0 Do Q".to_vec(),
            ));
            let mut xobjects = Dictionary::new();
            xobjects.set("Im0", Object::Reference(image_id));
            let mut resources = Dictionary::new();
            resources.set("XObject", Object::Dictionary(xobjects));
            let page_id = document.add_object(dictionary! {
                "Type" => "Page",
                "Parent" => pages_id,
                "Contents" => content_id,
                "Resources" => Object::Dictionary(resources),
                "MediaBox" => vec![0.into(), 0.into(), 16.into(), 16.into()],
            });
            page_ids.push(page_id);
        }

        document.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => page_ids.into_iter().map(Object::Reference).collect::<Vec<_>>(),
                "Count" => 3,
            }),
        );
        let catalog_id = document.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => pages_id,
        });
        document.trailer.set("Root", catalog_id);
        document
            .save(path)
            .expect("CCITT Group 4 fixture should be written");
        source_streams
    }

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
    fn consecutive_repeated_native_blocks_are_collapsed_conservatively() {
        let block = "询问：双方何时签订合同？\n回答：双方于二〇二四年一月一日签订书面合同，并约定按月付款。";
        let repeated = format!("{block}\n\n{block}\n\n{block}");
        assert_eq!(collapse_consecutive_repeated_blocks(&repeated), block);

        let table = "| 金额 | 金额 |\n| --- | --- |\n| 10,000 | 10,000 |";
        let repeated_table = format!("{table}\n\n{table}");
        assert_eq!(collapse_consecutive_repeated_blocks(&repeated_table), repeated_table);
    }

    #[test]
    fn native_candidate_prefers_collapsed_structured_text_over_inflated_chunks() {
        let block = "庭审记录：原告陈述合同签订、履行及欠款经过，被告对金额提出异议。";
        let structured = format!("{block}\n\n{block}\n\n{block}");
        let selected = select_native_page_text(&structured, block);
        assert_eq!(selected, block);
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
    fn page_marker_diagnostics_report_detected_and_missing_pages() {
        let parsed = parse_ocr_batch_markdown_with_diagnostics(
            "MAOTOUYING_PAGE_0001\n第一页正文\nMAOTOUYING_PAGE_0003\n第三页正文",
            &[1, 2, 3],
        );
        assert_eq!(parsed.detected_markers, vec![1, 3]);
        assert_eq!(parsed.pages.keys().copied().collect::<Vec<_>>(), vec![1, 3]);
    }

    #[test]
    fn renders_page_aware_markdown() {
        let pages = BTreeMap::from([(2, "正文".to_string())]);
        let markdown = render_pdf_markdown(2, &pages, true);
        assert!(markdown.contains("## 第 1 页"));
        assert!(markdown.contains("## 第 2 页\n\n正文"));
    }

    #[test]
    fn ocr_batches_preserve_ccitt_group4_streams_without_decoding() {
        let directory = tempdir().expect("temporary directory");
        let source_path = directory.path().join("ccitt-group4.pdf");
        let source_streams = write_ccitt_group4_fixture(&source_path);

        let result = build_pdf_ocr_batches(&source_path, &[1, 3])
            .expect("OCR batch should preserve source PDF pages");
        assert!(result.skipped_pages.is_empty());
        assert_eq!(result.batches.len(), 1);
        assert_eq!(result.batches[0].pages, vec![1, 3]);

        let batch = LopdfDocument::load_mem(&result.batches[0].bytes)
            .expect("generated OCR batch should be a valid PDF");
        let output_pages = batch.get_pages();
        assert_eq!(output_pages.len(), 2);
        for (output_page, source_page) in [1_u32, 3_u32].into_iter().enumerate() {
            let page_id = output_pages
                .get(&((output_page + 1) as u32))
                .expect("output page should exist");
            let content = batch
                .get_page_content(*page_id)
                .expect("output page content should be readable");
            let content = String::from_utf8_lossy(&content);
            let marker = format!("MAOTOUYING_PAGE_{:04}", source_page);
            let marker_position = content.find(&marker).expect("page marker should exist");
            let source_position = content.find("/Im0 Do").expect("source page should remain");
            assert!(marker_position < source_position);
        }

        let mut preserved_streams = batch
            .objects
            .values()
            .filter_map(|object| object.as_stream().ok())
            .filter(|stream| {
                stream
                    .dict
                    .get(b"Filter")
                    .and_then(Object::as_name)
                    .map(|name| name == b"CCITTFaxDecode")
                    .unwrap_or(false)
            })
            .map(|stream| stream.content.clone())
            .collect::<Vec<_>>();
        preserved_streams.sort();
        let mut expected_streams = vec![source_streams[0].clone(), source_streams[2].clone()];
        expected_streams.sort();
        assert_eq!(preserved_streams, expected_streams);
    }

    #[test]
    fn prepared_window_opens_source_once_for_batches_and_single_page_retry() {
        let directory = tempdir().expect("temporary directory");
        let source_path = directory.path().join("ccitt-window.pdf");
        write_ccitt_group4_fixture(&source_path);
        let load_count = Cell::new(0_u32);
        let window = prepare_pdf_ocr_window_with(&[1, 2, 3], || {
            load_count.set(load_count.get() + 1);
            LopdfDocument::load(&source_path)
                .map_err(|error| format!("fixture load failed: {error}"))
        })
        .expect("window should prepare");

        let batches = window.build_batches().expect("batches should build");
        assert_eq!(batches.batches.len(), 1);
        let retry = window
            .build_pdf_bytes(&[2])
            .expect("single page retry should build from prepared window");
        assert!(!retry.is_empty());
        assert_eq!(load_count.get(), 1);
    }

    #[test]
    fn oversized_single_page_is_skipped_while_other_pages_continue() {
        let mut batches = Vec::new();
        let mut skipped_pages = Vec::new();
        let mut build_bytes = |pages: &[u32]| {
            let oversized = pages.contains(&2);
            Ok(vec![0_u8; if oversized {
                OCR_BATCH_HARD_MAX_BYTES + 1
            } else {
                16
            }])
        };

        build_bounded_ocr_batches_with(
            &[1, 2, 3],
            0,
            &mut batches,
            &mut skipped_pages,
            &mut build_bytes,
        )
        .expect("oversized single pages should be skipped rather than fail the document");

        assert_eq!(
            batches.iter().map(|batch| batch.pages.clone()).collect::<Vec<_>>(),
            vec![vec![1], vec![3]]
        );
        assert_eq!(skipped_pages.len(), 1);
        assert_eq!(skipped_pages[0].0, 2);
        assert!(skipped_pages[0].1.contains("已跳过"));
    }

    #[test]
    fn previous_checkpoint_migration_preserves_ocr_and_discards_native_pages() {
        let directory = tempdir().expect("temporary directory");
        let source_path = directory.path().join("source.pdf");
        fs::write(&source_path, b"checkpoint source").expect("source should be written");
        let (checkpoint_path, mut checkpoint) = load_pdf_checkpoint(
            Some(directory.path()),
            &source_path,
            2,
            &[],
        )
        .expect("checkpoint should initialize");
        checkpoint.processor_version = PREVIOUS_PDF_PROCESSOR_VERSION.to_string();
        checkpoint.pages.insert(
            1,
            PdfPageCheckpoint {
                text: "付费 OCR 页".to_string(),
                source: PdfPageTextSource::Ocr,
                ocr_backend: Some("glm:glm-ocr".to_string()),
            },
        );
        checkpoint.pages.insert(
            2,
            PdfPageCheckpoint {
                text: "旧 native 页".to_string(),
                source: PdfPageTextSource::Native,
                ocr_backend: None,
            },
        );
        save_pdf_checkpoint(checkpoint_path.as_deref(), &checkpoint)
            .expect("old checkpoint should save");

        let (_, migrated) = load_pdf_checkpoint(
            Some(directory.path()),
            &source_path,
            2,
            &["glm:glm-ocr".to_string()],
        )
        .expect("old checkpoint should migrate");
        assert_eq!(migrated.processor_version, PDF_PROCESSOR_VERSION);
        assert!(migrated.pages.contains_key(&1));
        assert!(!migrated.pages.contains_key(&2));
    }
}
