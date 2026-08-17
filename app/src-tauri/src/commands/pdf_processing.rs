use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use lopdf::content::{Content, Operation};
use lopdf::{dictionary, Dictionary, Document as LopdfDocument, Object, ObjectId, Stream};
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
    add_pdf_page_labels, get_page_media_box, PdfPageLabelAlignment, PdfPageLabelPosition,
};

pub const PDF_PROCESSOR_VERSION: &str = "oxidize-pdf-4.1.0-lopdf-0.34.0-maotouying-5";
const PDF_PROCESSOR_VERSION_V4: &str = "oxidize-pdf-4.1.0-lopdf-0.34.0-maotouying-4";
const PDF_PROCESSOR_VERSION_V3: &str = "oxidize-pdf-4.1.0-lopdf-0.34.0-maotouying-3";
const PDF_PROCESSOR_VERSION_V2: &str = "oxidize-pdf-4.1.0-lopdf-0.34.0-maotouying-2";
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
const SCAN_DOMINANT_MIN_COVERAGE_RATIO: f64 = 0.75;
// Rebuild only image-only pages. Even a short vector text run is treated as
// mixed content and kept on the conservative object-preserving path.
const SCAN_DOMINANT_MAX_TEXT_BYTES: usize = 0;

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
    #[cfg(test)]
    rebuilt_pages: HashSet<u32>,
}

#[derive(Debug, Clone)]
struct ScanDominantPageCandidate {
    image_name: Vec<u8>,
    image_id: ObjectId,
    transform_operations: Vec<Operation>,
}

#[derive(Debug)]
pub struct OcrBatchParseResult {
    pub pages: BTreeMap<u32, String>,
    pub detected_markers: Vec<u32>,
    /// Text the provider returned that no page marker could be attributed to.
    ///
    /// Kept on its own channel rather than folded into `pages`: the caller must
    /// be able to surface recognised body text without any of it being mistaken
    /// for "what page N says". Never write this into the per-page checkpoint.
    pub unattributed_text: Option<String>,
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
            while index + width <= blocks.len() && candidate == &blocks[index..index + width] {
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
    let (canonical_case, canonical_source) =
        resolve_existing_case_path(case_path, source_path, ExpectedPathKind::File)?;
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

fn is_compatible_pdf_processor_version(version: &str) -> bool {
    matches!(
        version,
        PDF_PROCESSOR_VERSION
            | PDF_PROCESSOR_VERSION_V4
            | PDF_PROCESSOR_VERSION_V3
            | PDF_PROCESSOR_VERSION_V2
    )
}

fn migrate_checkpoint_processor_version(checkpoint: &mut PdfProcessingCheckpoint) {
    match checkpoint.processor_version.as_str() {
        PDF_PROCESSOR_VERSION => {}
        PDF_PROCESSOR_VERSION_V4 | PDF_PROCESSOR_VERSION_V3 => {
            // Processor v5 replaces the ambiguous same-token multi-page OCR
            // boundary contract. Older OCR pages cannot reveal whether they
            // came from a safe single-page request or a contaminated multi-page
            // slice, so retain only native text pages.
            checkpoint
                .pages
                .retain(|_, page| page.source == PdfPageTextSource::Native);
            checkpoint.processor_version = PDF_PROCESSOR_VERSION.to_string();
        }
        PDF_PROCESSOR_VERSION_V2 => {
            // Native normalization changed after v2, while v5 also invalidates
            // every old OCR page. No v2 page is safe to migrate.
            checkpoint.pages.clear();
            checkpoint.processor_version = PDF_PROCESSOR_VERSION.to_string();
        }
        _ => {}
    }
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
            ) && is_compatible_pdf_processor_version(&checkpoint.processor_version)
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
    migrate_checkpoint_processor_version(&mut checkpoint);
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
    let mut checkpoint = serde_json::from_slice::<PdfProcessingCheckpoint>(&bytes)
        .map_err(|error| format!("FILE_IO: 解析大 PDF 检查点失败：{}", error))?;
    let (source_size_bytes, source_modified_ns) = source_version(source_path)?;
    let page_count = get_pdf_page_count(source_path)?;
    if !matches!(
        checkpoint.schema_version,
        LEGACY_CHECKPOINT_SCHEMA_VERSION | CHECKPOINT_SCHEMA_VERSION
    ) || !is_compatible_pdf_processor_version(&checkpoint.processor_version)
        || checkpoint.source_size_bytes != source_size_bytes
        || checkpoint.source_modified_ns != source_modified_ns
        || checkpoint.page_count != page_count
        || checkpoint.pages.is_empty()
    {
        return Ok(None);
    }
    migrate_checkpoint_processor_version(&mut checkpoint);
    let pages = checkpoint
        .pages
        .iter()
        .map(|(page_number, page)| (*page_number, page.text.clone()))
        .collect::<BTreeMap<_, _>>();
    if pages.is_empty() {
        return Ok(None);
    }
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

fn is_scan_dominant_page(
    image_resource_count: usize,
    image_draw_count: usize,
    xobject_draw_count: usize,
    text_bytes: usize,
    coverage_ratio: f64,
) -> bool {
    image_resource_count == 1
        && image_draw_count == 1
        && xobject_draw_count == 1
        && text_bytes <= SCAN_DOMINANT_MAX_TEXT_BYTES
        && coverage_ratio.is_finite()
        && coverage_ratio >= SCAN_DOMINANT_MIN_COVERAGE_RATIO
}

fn object_number(object: &Object) -> Option<f64> {
    match object {
        Object::Integer(value) => Some(*value as f64),
        Object::Real(value) => Some(*value as f64),
        _ => None,
    }
}

fn matrix_area_scale(operands: &[Object]) -> Option<f64> {
    if operands.len() != 6 {
        return None;
    }
    let a = object_number(&operands[0])?;
    let b = object_number(&operands[1])?;
    let c = object_number(&operands[2])?;
    let d = object_number(&operands[3])?;
    let determinant = (a * d - b * c).abs();
    determinant.is_finite().then_some(determinant)
}

fn text_operand_bytes(object: &Object) -> usize {
    match object {
        Object::String(bytes, _) => bytes.len(),
        Object::Array(values) => values.iter().map(text_operand_bytes).sum(),
        _ => 0,
    }
}

fn inherited_page_object(
    document: &LopdfDocument,
    page_id: ObjectId,
    key: &[u8],
) -> Option<Object> {
    let mut current = Some(page_id);
    let mut visited = HashSet::new();
    while let Some(object_id) = current {
        if !visited.insert(object_id) {
            return None;
        }
        let node = document.get_dictionary(object_id).ok()?;
        if let Ok(value) = node.get(key) {
            return Some(value.clone());
        }
        current = node.get(b"Parent").and_then(Object::as_reference).ok();
    }
    None
}

fn resolve_dictionary(document: &LopdfDocument, object: &Object) -> Option<Dictionary> {
    match object {
        Object::Dictionary(dictionary) => Some(dictionary.clone()),
        Object::Reference(object_id) => document.get_dictionary(*object_id).ok().cloned(),
        _ => None,
    }
}

fn scan_dominant_page_candidate(
    document: &LopdfDocument,
    page_id: ObjectId,
) -> Option<ScanDominantPageCandidate> {
    let resources = inherited_page_object(document, page_id, b"Resources")?;
    let resources = resolve_dictionary(document, &resources)?;
    let xobjects = resources.get(b"XObject").ok()?;
    let xobjects = resolve_dictionary(document, xobjects)?;
    let image_resources = xobjects
        .iter()
        .filter_map(|(name, value)| {
            let image_id = value.as_reference().ok()?;
            let image = document.get_object(image_id).ok()?.as_stream().ok()?;
            let is_image = image
                .dict
                .get(b"Subtype")
                .and_then(Object::as_name)
                .map(|subtype| subtype == b"Image")
                .unwrap_or(false);
            is_image.then(|| (name.clone(), image_id))
        })
        .collect::<BTreeMap<_, _>>();

    let (left, bottom, right, top) = get_page_media_box(document, page_id).ok()?;
    let page_area = ((right - left) * (top - bottom)).abs();
    if page_area <= f64::EPSILON {
        return None;
    }

    let content = document.get_page_content(page_id).ok()?;
    let content = Content::decode(&content).ok()?;
    let mut transform_operations = Vec::new();
    let mut transform_stack = Vec::new();
    let mut area_scale = 1.0_f64;
    let mut image_draws = Vec::new();
    let mut xobject_draw_count = 0_usize;
    let mut text_bytes = 0_usize;

    for operation in content.operations {
        match operation.operator.as_str() {
            "q" => transform_stack.push((transform_operations.len(), area_scale)),
            "Q" => {
                let (transform_len, restored_area_scale) = transform_stack.pop()?;
                transform_operations.truncate(transform_len);
                area_scale = restored_area_scale;
            }
            "cm" => {
                let operation_area_scale = matrix_area_scale(&operation.operands)?;
                area_scale *= operation_area_scale;
                if !area_scale.is_finite() {
                    return None;
                }
                transform_operations.push(operation.clone());
            }
            "Tj" | "TJ" | "'" | "\"" => {
                text_bytes = text_bytes.saturating_add(
                    operation
                        .operands
                        .iter()
                        .map(text_operand_bytes)
                        .sum::<usize>(),
                );
            }
            "Do" => {
                xobject_draw_count = xobject_draw_count.saturating_add(1);
                let image_name = operation.operands.first()?.as_name().ok()?;
                if let Some(image_id) = image_resources.get(image_name) {
                    image_draws.push(ScanDominantPageCandidate {
                        image_name: image_name.to_vec(),
                        image_id: *image_id,
                        transform_operations: transform_operations.clone(),
                    });
                }
            }
            _ => {}
        }
    }

    let coverage_ratio = area_scale_for_candidate(&image_draws, page_area);
    if !is_scan_dominant_page(
        image_resources.len(),
        image_draws.len(),
        xobject_draw_count,
        text_bytes,
        coverage_ratio,
    ) {
        return None;
    }
    image_draws.into_iter().next()
}

fn area_scale_for_candidate(candidates: &[ScanDominantPageCandidate], page_area: f64) -> f64 {
    candidates
        .first()
        .and_then(|candidate| {
            candidate
                .transform_operations
                .iter()
                .try_fold(1.0_f64, |scale, operation| {
                    matrix_area_scale(&operation.operands).map(|value| scale * value)
                })
        })
        .map(|image_area| image_area / page_area)
        .unwrap_or(0.0)
}

fn rebuild_scan_dominant_page(
    document: &mut LopdfDocument,
    page_id: ObjectId,
    candidate: &ScanDominantPageCandidate,
) -> Result<(), String> {
    let parent = document
        .get_dictionary(page_id)
        .and_then(|page| page.get(b"Parent"))
        .and_then(Object::as_reference)
        .map_err(|error| format!("FILE_IO: 读取扫描页父节点失败：{}", error))?;
    let (left, bottom, right, top) = get_page_media_box(document, page_id)?;
    let rotate = inherited_page_object(document, page_id, b"Rotate");
    let user_unit = inherited_page_object(document, page_id, b"UserUnit");

    let mut operations = Vec::with_capacity(candidate.transform_operations.len() + 3);
    operations.push(Operation::new("q", vec![]));
    operations.extend(candidate.transform_operations.clone());
    operations.push(Operation::new(
        "Do",
        vec![Object::Name(candidate.image_name.clone())],
    ));
    operations.push(Operation::new("Q", vec![]));
    let content = Content { operations }
        .encode()
        .map_err(|error| format!("FILE_IO: 生成扫描页内容失败：{}", error))?;
    let content_id = document.add_object(Stream::new(Dictionary::new(), content));

    let mut xobjects = Dictionary::new();
    xobjects.set(
        candidate.image_name.clone(),
        Object::Reference(candidate.image_id),
    );
    let mut resources = Dictionary::new();
    resources.set("XObject", Object::Dictionary(xobjects));
    let mut page = dictionary! {
        "Type" => "Page",
        "Parent" => parent,
        "Contents" => content_id,
        "Resources" => resources,
        "MediaBox" => vec![left.into(), bottom.into(), right.into(), top.into()],
        "CropBox" => vec![left.into(), bottom.into(), right.into(), top.into()],
    };
    if let Some(rotate) = rotate {
        page.set("Rotate", rotate);
    }
    if let Some(user_unit) = user_unit {
        page.set("UserUnit", user_unit);
    }
    document.objects.insert(page_id, Object::Dictionary(page));
    Ok(())
}

fn sanitize_pdf_trailer_for_full_rewrite(document: &mut LopdfDocument) {
    // `lopdf::Document::load` keeps the latest trailer from an incrementally
    // updated PDF. Its Prev/XRefStm offsets point into the original byte stream
    // and become invalid when `save_to` writes a new self-contained document.
    // Keep every semantic trailer entry (Root, Info, ID, Encrypt, ...), but drop
    // only the cross-reference links that cannot survive a full rewrite.
    document.trailer.remove(b"Prev");
    document.trailer.remove(b"XRefStm");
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
    let page_entries = pages
        .iter()
        .map(|page_number| {
            source_pages
                .get(page_number)
                .copied()
                .map(|page_id| (*page_number, page_id))
                .ok_or_else(|| {
                    format!(
                        "FILE_IO: OCR 请求包含不存在的 PDF 第 {} 页（文件共 {} 页）。",
                        page_number,
                        source_pages.len()
                    )
                })
        })
        .collect::<Result<Vec<_>, _>>()?;
    let begin_labels = page_entries
        .iter()
        .map(|(page_number, page_id)| {
            (
                *page_id,
                format!("MAOTOUYING_PAGE_{:04}_BEGIN", page_number),
            )
        })
        .collect::<Vec<_>>();
    let end_labels = page_entries
        .iter()
        .map(|(page_number, page_id)| (*page_id, format!("MAOTOUYING_PAGE_{:04}_END", page_number)))
        .collect::<Vec<_>>();

    #[cfg(test)]
    let mut rebuilt_pages = HashSet::new();
    for (_page_number, page_id) in &page_entries {
        let Some(candidate) = scan_dominant_page_candidate(&document, *page_id) else {
            continue;
        };
        // Inspection or rebuilding failures deliberately fall back to the
        // original page object so mixed/vector pages can never lose content.
        if rebuild_scan_dominant_page(&mut document, *page_id, &candidate).is_ok() {
            #[cfg(test)]
            {
                rebuilt_pages.insert(*_page_number);
            }
        }
    }

    add_pdf_page_labels(
        &mut document,
        &begin_labels,
        OCR_PAGE_HEADER_HEIGHT,
        OCR_PAGE_HEADER_FONT_SIZE,
        OCR_PAGE_HEADER_BASELINE_OFFSET,
        PdfPageLabelPosition::Top,
        PdfPageLabelAlignment::Left {
            margin: OCR_PAGE_HEADER_LEFT_MARGIN,
        },
        b"MtyOcrF1",
    )?;
    // The bottom carrier has a distinct END token. Multi-page OCR output is
    // attributed only when every expected page returns an ordered BEGIN/END
    // pair; a lone middle/bottom token can never masquerade as a page start.
    add_pdf_page_labels(
        &mut document,
        &end_labels,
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

    sanitize_pdf_trailer_for_full_rewrite(&mut document);
    let mut bytes = Vec::new();
    document
        .save_to(&mut bytes)
        .map_err(|error| format!("FILE_IO: 生成 OCR 临时 PDF 失败：{}", error))?;
    Ok(PreparedPdfOcrWindow {
        page_numbers: pages.to_vec(),
        bytes,
        #[cfg(test)]
        rebuilt_pages,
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
        sanitize_pdf_trailer_for_full_rewrite(&mut document);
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
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    enum BoundaryKind {
        Begin,
        End,
    }

    #[derive(Debug, Clone, Copy)]
    struct BoundaryEvent {
        page_number: u32,
        kind: Option<BoundaryKind>,
        start: usize,
        end: usize,
    }

    let marker = Regex::new(r"(?i)MAOTOUYING[\s_-]*PAGE[\s_-]*0*(\d{1,6})(?:[\s_-]*(BEGIN|END))?")
        .expect("static OCR page marker regex");
    let events = marker
        .captures_iter(markdown)
        .filter_map(|captures| {
            let page_number = captures.get(1)?.as_str().parse::<u32>().ok()?;
            let full = captures.get(0)?;
            let kind = captures.get(2).and_then(|value| {
                if value.as_str().eq_ignore_ascii_case("BEGIN") {
                    Some(BoundaryKind::Begin)
                } else if value.as_str().eq_ignore_ascii_case("END") {
                    Some(BoundaryKind::End)
                } else {
                    None
                }
            });
            Some(BoundaryEvent {
                page_number,
                kind,
                start: full.start(),
                end: full.end(),
            })
        })
        .collect::<Vec<_>>();
    let mut detected_markers = events
        .iter()
        .map(|event| event.page_number)
        .collect::<Vec<_>>();
    detected_markers.sort_unstable();
    detected_markers.dedup();

    if expected_pages.len() == 1 {
        let stripped = marker.replace_all(markdown, "");
        let text = normalize_page_text(&stripped);
        let mut pages = BTreeMap::new();
        if !text.is_empty() {
            pages.insert(expected_pages[0], text);
        }
        return OcrBatchParseResult {
            pages,
            detected_markers,
            unattributed_text: None,
        };
    }

    let boundary_contract_complete = events.len() == expected_pages.len() * 2
        && expected_pages
            .iter()
            .enumerate()
            .all(|(index, page_number)| {
                let begin = events.get(index * 2);
                let end = events.get(index * 2 + 1);
                matches!(
                    (begin, end),
                    (Some(begin), Some(end))
                        if begin.page_number == *page_number
                            && begin.kind == Some(BoundaryKind::Begin)
                            && end.page_number == *page_number
                            && end.kind == Some(BoundaryKind::End)
                            && begin.end <= end.start
                )
            });

    if !boundary_contract_complete {
        let stripped = marker.replace_all(markdown, "");
        let text = normalize_page_text(&stripped);
        return OcrBatchParseResult {
            pages: BTreeMap::new(),
            detected_markers,
            unattributed_text: (!text.is_empty()).then_some(text),
        };
    }

    let pages = expected_pages
        .iter()
        .enumerate()
        .filter_map(|(index, page_number)| {
            let begin = events[index * 2];
            let end = events[index * 2 + 1];
            let text = normalize_page_text(&markdown[begin.end..end.start]);
            (!text.is_empty()).then_some((*page_number, text))
        })
        .collect::<BTreeMap<_, _>>();

    OcrBatchParseResult {
        pages,
        detected_markers,
        unattributed_text: None,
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
    use std::cell::Cell;
    use tempfile::tempdir;

    fn write_ccitt_group4_fixture(path: &Path) -> Vec<Vec<u8>> {
        write_scan_fixture(path, 3, 24, 0, &HashSet::new())
    }

    fn append_incremental_revision(path: &Path) {
        let previous_bytes = fs::read(path).expect("fixture bytes should be readable");
        let previous_document = LopdfDocument::load_mem(&previous_bytes)
            .expect("fixture base document should be readable");
        let mut incremental =
            lopdf::IncrementalDocument::create_from(previous_bytes, previous_document);
        let info_id = incremental.new_document.add_object(dictionary! {
            "Producer" => Object::string_literal("incremental fixture"),
        });
        incremental.new_document.trailer.set("Info", info_id);
        incremental
            .save(path)
            .expect("incremental fixture revision should be written");
    }

    fn write_scan_fixture(
        path: &Path,
        page_count: u32,
        image_bytes_per_page: usize,
        extra_resource_bytes_per_page: usize,
        mixed_pages: &HashSet<u32>,
    ) -> Vec<Vec<u8>> {
        let mut document = LopdfDocument::with_version("1.4");
        let pages_id = document.new_object_id();
        let mut page_ids = Vec::new();
        let mut source_streams = Vec::new();

        for page_number in 1..=page_count {
            let ccitt_bytes = vec![
                0x20 + u8::try_from(page_number % 32).unwrap_or_default();
                image_bytes_per_page + page_number as usize
            ];
            source_streams.push(ccitt_bytes.clone());
            let image_id = document.add_object(Stream::new(
                dictionary! {
                    "Type" => "XObject",
                    "Subtype" => "Image",
                    "Width" => 595,
                    "Height" => 842,
                    "ColorSpace" => "DeviceGray",
                    "BitsPerComponent" => 1,
                    "Filter" => "CCITTFaxDecode",
                    "DecodeParms" => Object::Dictionary(dictionary! {
                        "K" => -1,
                        "Columns" => 595,
                        "Rows" => 842,
                        "BlackIs1" => false,
                    }),
                },
                ccitt_bytes,
            ));
            let mixed_text = "MIXED_VECTOR_TEXT_".repeat(4);
            let content = if mixed_pages.contains(&page_number) {
                format!(
                    "BT /F1 10 Tf 20 800 Td ({mixed_text}) Tj ET q 595 0 0 842 0 0 cm /Im0 Do Q"
                )
                .into_bytes()
            } else {
                b"q 595 0 0 842 0 0 cm /Im0 Do Q".to_vec()
            };
            let content_id = document.add_object(Stream::new(dictionary! {}, content));
            let mut xobjects = Dictionary::new();
            xobjects.set("Im0", Object::Reference(image_id));
            let mut resources = Dictionary::new();
            resources.set("XObject", Object::Dictionary(xobjects));
            if mixed_pages.contains(&page_number) {
                let font_id = document.add_object(dictionary! {
                    "Type" => "Font",
                    "Subtype" => "Type1",
                    "BaseFont" => "Helvetica",
                });
                resources.set("Font", Object::Dictionary(dictionary! { "F1" => font_id }));
            }
            if extra_resource_bytes_per_page > 0 {
                let padding_id = document.add_object(Stream::new(
                    dictionary! {},
                    vec![0x5a; extra_resource_bytes_per_page],
                ));
                resources.set("MtyFixturePadding", Object::Reference(padding_id));
            }
            let page_id = document.add_object(dictionary! {
                "Type" => "Page",
                "Parent" => pages_id,
                "Contents" => content_id,
                "Resources" => Object::Dictionary(resources),
                "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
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
    fn scan_dominant_decision_requires_one_full_page_image_without_significant_text() {
        assert!(is_scan_dominant_page(1, 1, 1, 0, 1.0));
        assert!(!is_scan_dominant_page(2, 1, 1, 0, 1.0));
        assert!(!is_scan_dominant_page(1, 2, 2, 0, 1.0));
        assert!(!is_scan_dominant_page(
            1,
            1,
            1,
            SCAN_DOMINANT_MAX_TEXT_BYTES + 1,
            1.0,
        ));
        assert!(!is_scan_dominant_page(1, 1, 1, 0, 0.5));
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
        assert_eq!(
            collapse_consecutive_repeated_blocks(&repeated_table),
            repeated_table
        );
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
            "MAOTOUYING_PAGE_0001_BEGIN\n第一页正文\nMAOTOUYING_PAGE_0001_END\n\
             MAOTOUYING-PAGE-0002-BEGIN\n第二页正文\nMAOTOUYING-PAGE-0002-END",
            &[1, 2],
        );
        assert_eq!(parsed.get(&1).map(String::as_str), Some("第一页正文"));
        assert_eq!(parsed.get(&2).map(String::as_str), Some("第二页正文"));
    }

    #[test]
    fn keeps_multi_page_text_when_no_marker_came_back() {
        // The field failure: GLM returned real body text but transcribed none of
        // the stamped markers, and the whole batch used to be discarded.
        let parsed = parse_ocr_batch_markdown_with_diagnostics(
            "民事起诉状\n原告……\n\n第二页正文……",
            &[2, 3, 4],
        );

        assert!(
            parsed.pages.is_empty(),
            "no page may claim unattributed text"
        );
        assert!(parsed.detected_markers.is_empty());
        let recovered = parsed
            .unattributed_text
            .expect("recognised text must survive the missing markers");
        assert!(recovered.contains("民事起诉状"));
        assert!(recovered.contains("第二页正文"));
    }

    #[test]
    fn does_not_report_unattributed_text_when_pages_were_attributed() {
        let parsed = parse_ocr_batch_markdown_with_diagnostics(
            "MAOTOUYING_PAGE_0001_BEGIN\n第一页正文\nMAOTOUYING_PAGE_0001_END\n\
             MAOTOUYING_PAGE_0002_BEGIN\n第二页正文\nMAOTOUYING_PAGE_0002_END",
            &[1, 2],
        );

        assert_eq!(parsed.pages.len(), 2);
        assert!(parsed.unattributed_text.is_none());
    }

    #[test]
    fn keeps_the_single_page_fallback_instead_of_reporting_it_unattributed() {
        let parsed = parse_ocr_batch_markdown_with_diagnostics("单页正文，无标记", &[7]);

        assert_eq!(
            parsed.pages.get(&7).map(String::as_str),
            Some("单页正文，无标记")
        );
        assert!(parsed.unattributed_text.is_none());
    }

    #[test]
    fn page_marker_diagnostics_report_detected_and_missing_pages() {
        let parsed = parse_ocr_batch_markdown_with_diagnostics(
            "MAOTOUYING_PAGE_0001_BEGIN\n第一页正文\nMAOTOUYING_PAGE_0001_END\n\
             MAOTOUYING_PAGE_0003_BEGIN\n第三页正文\nMAOTOUYING_PAGE_0003_END",
            &[1, 2, 3],
        );
        assert_eq!(parsed.detected_markers, vec![1, 3]);
        assert!(parsed.pages.is_empty());
        let unattributed = parsed
            .unattributed_text
            .expect("an incomplete boundary contract must remain unattributed");
        assert!(unattributed.contains("第一页正文"));
        assert!(unattributed.contains("第三页正文"));
    }

    #[test]
    fn legacy_same_token_markers_never_attribute_multi_page_text() {
        let parsed = parse_ocr_batch_markdown_with_diagnostics(
            "MAOTOUYING_PAGE_0002\n第二页正文\nMAOTOUYING_PAGE_0003\n第三页正文",
            &[2, 3],
        );

        assert_eq!(parsed.detected_markers, vec![2, 3]);
        assert!(parsed.pages.is_empty());
        let unattributed = parsed
            .unattributed_text
            .expect("legacy multi-page markers are ambiguous");
        assert!(unattributed.contains("第二页正文"));
        assert!(unattributed.contains("第三页正文"));
    }

    #[test]
    fn partial_marker_cannot_swallow_the_following_page() {
        let parsed = parse_ocr_batch_markdown_with_diagnostics(
            "第二页未标记正文\nMAOTOUYING_PAGE_0003\n第四页正文不得写入第三页",
            &[2, 3, 4],
        );

        assert_eq!(parsed.detected_markers, vec![3]);
        assert!(parsed.pages.is_empty());
        let unattributed = parsed
            .unattributed_text
            .expect("partial markers must preserve text without page claims");
        assert!(unattributed.contains("第四页正文不得写入第三页"));
    }

    #[test]
    fn complete_but_out_of_order_boundary_pairs_are_rejected() {
        let parsed = parse_ocr_batch_markdown_with_diagnostics(
            "MAOTOUYING_PAGE_0001_BEGIN\n第一页\nMAOTOUYING_PAGE_0001_END\n\
             MAOTOUYING_PAGE_0003_BEGIN\n第三页\nMAOTOUYING_PAGE_0003_END\n\
             MAOTOUYING_PAGE_0002_BEGIN\n第二页\nMAOTOUYING_PAGE_0002_END",
            &[1, 2, 3],
        );

        assert_eq!(parsed.detected_markers, vec![1, 2, 3]);
        assert!(parsed.pages.is_empty());
        assert!(parsed.unattributed_text.is_some());
    }

    #[test]
    fn duplicate_or_incomplete_boundary_events_are_rejected() {
        for markdown in [
            "MAOTOUYING_PAGE_0001_BEGIN\n第一页\nMAOTOUYING_PAGE_0001_BEGIN\n\
             MAOTOUYING_PAGE_0001_END\nMAOTOUYING_PAGE_0002_BEGIN\n第二页\n\
             MAOTOUYING_PAGE_0002_END",
            "MAOTOUYING_PAGE_0001_BEGIN\n第一页\nMAOTOUYING_PAGE_0001_END\n\
             MAOTOUYING_PAGE_0002_BEGIN\n第二页缺少 END",
        ] {
            let parsed = parse_ocr_batch_markdown_with_diagnostics(markdown, &[1, 2]);

            assert!(parsed.pages.is_empty());
            assert!(parsed.unattributed_text.is_some());
        }
    }

    #[test]
    fn unknown_boundary_page_rejects_an_otherwise_complete_batch() {
        let parsed = parse_ocr_batch_markdown_with_diagnostics(
            "MAOTOUYING_PAGE_0001_BEGIN\n第一页\nMAOTOUYING_PAGE_0001_END\n\
             MAOTOUYING_PAGE_0099_BEGIN\n未知页\nMAOTOUYING_PAGE_0099_END\n\
             MAOTOUYING_PAGE_0002_BEGIN\n第二页\nMAOTOUYING_PAGE_0002_END",
            &[1, 2],
        );

        assert_eq!(parsed.detected_markers, vec![1, 2, 99]);
        assert!(parsed.pages.is_empty());
        assert!(parsed
            .unattributed_text
            .is_some_and(|text| text.contains("未知页")));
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
            let begin_marker = format!("MAOTOUYING_PAGE_{:04}_BEGIN", source_page);
            let end_marker = format!("MAOTOUYING_PAGE_{:04}_END", source_page);
            let begin_position = content
                .find(&begin_marker)
                .expect("BEGIN page marker should exist");
            let end_position = content
                .find(&end_marker)
                .expect("END page marker should exist");
            let source_position = content.find("/Im0 Do").expect("source page should remain");
            assert!(begin_position < source_position);
            assert!(source_position < end_position);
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
    fn thirty_two_scan_pages_rebuild_below_nine_mib_without_splitting() {
        let directory = tempdir().expect("temporary directory");
        let source_path = directory.path().join("scan-32-pages.pdf");
        let pages = (1..=32).collect::<Vec<_>>();
        write_scan_fixture(&source_path, 32, 256 * 1024, 160 * 1024, &HashSet::new());
        let source_bytes = fs::metadata(&source_path).expect("fixture metadata").len();
        assert!(source_bytes > OCR_BATCH_HARD_MAX_BYTES as u64);

        let window = prepare_pdf_ocr_window(&source_path, &pages)
            .expect("scan-dominant window should prepare");
        assert_eq!(window.rebuilt_pages.len(), 32);
        let result = window.build_batches().expect("batch should build");
        assert!(result.skipped_pages.is_empty());
        assert_eq!(result.batches.len(), 1);
        assert_eq!(result.batches[0].split_depth, 0);
        assert!(
            result.batches[0].bytes.len() <= 9 * 1024 * 1024,
            "clean 32-page batch was {:.2} MiB",
            result.batches[0].bytes.len() as f64 / 1_048_576.0,
        );
        eprintln!(
            "PERF-1 fixture: source={:.2} MiB, clean_batch={:.2} MiB, batches={}",
            source_bytes as f64 / 1_048_576.0,
            result.batches[0].bytes.len() as f64 / 1_048_576.0,
            result.batches.len(),
        );

        let batch = LopdfDocument::load_mem(&result.batches[0].bytes)
            .expect("clean scan batch should remain valid");
        for (local_page, page_id) in batch.get_pages() {
            let content = batch
                .get_page_content(page_id)
                .expect("page content should be readable");
            let marker = format!("MAOTOUYING_PAGE_{local_page:04}");
            assert!(String::from_utf8_lossy(&content).matches(&marker).count() >= 2);
        }
    }

    #[test]
    fn mixed_window_rebuilds_only_scan_pages_and_preserves_page_order() {
        let directory = tempdir().expect("temporary directory");
        let source_path = directory.path().join("mixed-window.pdf");
        write_scan_fixture(&source_path, 3, 64, 4096, &HashSet::from([2]));

        let window =
            prepare_pdf_ocr_window(&source_path, &[1, 2, 3]).expect("mixed window should prepare");
        assert_eq!(window.rebuilt_pages, HashSet::from([1, 3]));
        let batch =
            LopdfDocument::load_mem(&window.bytes).expect("mixed OCR window should remain valid");
        assert_eq!(batch.get_pages().len(), 3);

        for (local_page, original_page) in [1_u32, 2, 3].into_iter().enumerate() {
            let page_id = batch.get_pages()[&((local_page + 1) as u32)];
            let content = batch
                .get_page_content(page_id)
                .expect("mixed page content should be readable");
            let content = String::from_utf8_lossy(&content);
            assert!(content.contains(&format!("MAOTOUYING_PAGE_{original_page:04}")));
            assert_eq!(content.contains("MIXED_VECTOR_TEXT_"), original_page == 2);
        }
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
    fn incremental_pdf_trailer_is_sanitized_for_ocr_windows_and_retries() {
        let directory = tempdir().expect("temporary directory");
        let source_path = directory.path().join("incremental-scan.pdf");
        write_ccitt_group4_fixture(&source_path);
        append_incremental_revision(&source_path);

        let source = LopdfDocument::load(&source_path)
            .expect("incrementally updated source should remain readable");
        assert!(source.trailer.has(b"Prev"));

        let window = prepare_pdf_ocr_window(&source_path, &[1, 2, 3])
            .expect("incremental source should prepare an OCR window");
        let full_window = LopdfDocument::load_mem(&window.bytes)
            .expect("rewritten OCR window should have a valid self-contained trailer");
        assert_eq!(full_window.get_pages().len(), 3);
        assert!(!full_window.trailer.has(b"Prev"));
        assert!(!full_window.trailer.has(b"XRefStm"));

        let retry_bytes = window
            .build_pdf_bytes(&[2])
            .expect("single-page retry should build from the sanitized window");
        let retry = LopdfDocument::load_mem(&retry_bytes)
            .expect("single-page retry should remain a valid PDF");
        assert_eq!(retry.get_pages().len(), 1);
        assert!(!retry.trailer.has(b"Prev"));
        assert!(!retry.trailer.has(b"XRefStm"));
    }

    #[test]
    fn oversized_single_page_is_skipped_while_other_pages_continue() {
        let mut batches = Vec::new();
        let mut skipped_pages = Vec::new();
        let mut build_bytes = |pages: &[u32]| {
            let oversized = pages.contains(&2);
            Ok(vec![
                0_u8;
                if oversized {
                    OCR_BATCH_HARD_MAX_BYTES + 1
                } else {
                    16
                }
            ])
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
            batches
                .iter()
                .map(|batch| batch.pages.clone())
                .collect::<Vec<_>>(),
            vec![vec![1], vec![3]]
        );
        assert_eq!(skipped_pages.len(), 1);
        assert_eq!(skipped_pages[0].0, 2);
        assert!(skipped_pages[0].1.contains("已跳过"));
    }

    #[test]
    fn v2_checkpoint_migration_discards_all_untrusted_pages() {
        let directory = tempdir().expect("temporary directory");
        let source_path = directory.path().join("source.pdf");
        fs::write(&source_path, b"checkpoint source").expect("source should be written");
        let (checkpoint_path, mut checkpoint) =
            load_pdf_checkpoint(Some(directory.path()), &source_path, 2, &[])
                .expect("checkpoint should initialize");
        checkpoint.processor_version = PDF_PROCESSOR_VERSION_V2.to_string();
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
        assert!(migrated.pages.is_empty());
    }

    #[test]
    fn v3_checkpoint_migration_preserves_only_native_pages() {
        let directory = tempdir().expect("temporary directory");
        let source_path = directory.path().join("source.pdf");
        fs::write(&source_path, b"checkpoint source").expect("source should be written");
        let (checkpoint_path, mut checkpoint) =
            load_pdf_checkpoint(Some(directory.path()), &source_path, 2, &[])
                .expect("checkpoint should initialize");
        checkpoint.processor_version = PDF_PROCESSOR_VERSION_V3.to_string();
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
                text: "有效 native 页".to_string(),
                source: PdfPageTextSource::Native,
                ocr_backend: None,
            },
        );
        save_pdf_checkpoint(checkpoint_path.as_deref(), &checkpoint)
            .expect("v3 checkpoint should save");

        let (_, migrated) = load_pdf_checkpoint(
            Some(directory.path()),
            &source_path,
            2,
            &["glm:glm-ocr".to_string()],
        )
        .expect("v3 checkpoint should migrate");
        assert_eq!(migrated.processor_version, PDF_PROCESSOR_VERSION);
        assert_eq!(migrated.pages.len(), 1);
        assert!(!migrated.pages.contains_key(&1));
        assert!(migrated.pages.contains_key(&2));
    }

    #[test]
    fn v4_checkpoint_migration_drops_ambiguous_ocr_pages() {
        let directory = tempdir().expect("temporary directory");
        let source_path = directory.path().join("source.pdf");
        fs::write(&source_path, b"checkpoint source").expect("source should be written");
        let (checkpoint_path, mut checkpoint) =
            load_pdf_checkpoint(Some(directory.path()), &source_path, 2, &[])
                .expect("checkpoint should initialize");
        checkpoint.processor_version = PDF_PROCESSOR_VERSION_V4.to_string();
        checkpoint.pages.insert(
            1,
            PdfPageCheckpoint {
                text: "可能被多页边界污染的 OCR 页".to_string(),
                source: PdfPageTextSource::Ocr,
                ocr_backend: Some("glm:glm-ocr".to_string()),
            },
        );
        checkpoint.pages.insert(
            2,
            PdfPageCheckpoint {
                text: "有效 native 页".to_string(),
                source: PdfPageTextSource::Native,
                ocr_backend: None,
            },
        );
        save_pdf_checkpoint(checkpoint_path.as_deref(), &checkpoint)
            .expect("v4 checkpoint should save");

        let (_, migrated) = load_pdf_checkpoint(
            Some(directory.path()),
            &source_path,
            2,
            &["glm:glm-ocr".to_string()],
        )
        .expect("v4 checkpoint should migrate");
        assert_eq!(migrated.processor_version, PDF_PROCESSOR_VERSION);
        assert_eq!(migrated.pages.len(), 1);
        assert!(!migrated.pages.contains_key(&1));
        assert!(migrated.pages.contains_key(&2));
    }
}
