use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use lopdf::content::{Content, Operation};
use lopdf::{dictionary, xobject, Dictionary, Document, Object, ObjectId, Stream};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{Emitter, State, WebviewWindow};

use crate::commands::baidu_ocr::{self, BaiduOcrConfig, BaiduOcrMode, BaiduOcrOutput};
use crate::commands::fs::{atomic_write_bytes, preprocess_file};
use crate::commands::pdf_processing::{
    build_pdf_ocr_batches, extract_native_page_batch,
    get_pdf_page_count as get_oxidize_pdf_page_count, load_pdf_checkpoint, normalize_page_text,
    parse_ocr_batch_markdown, render_pdf_page_range_markdown, save_pdf_checkpoint,
    PdfPageCheckpoint, PdfPageTextSource, PDF_PAGE_BATCH_SIZE,
};

const DOCUMENT_READ_PROGRESS_EVENT: &str = "document-read-progress";
const DEFAULT_GLM_OCR_API_URL: &str = "https://open.bigmodel.cn/api/paas/v4/layout_parsing";
const DEFAULT_GLM_OCR_MODEL: &str = "glm-ocr";
const OCR_CONNECT_TIMEOUT_SECONDS: u64 = 20;
const OCR_REQUEST_TIMEOUT_SECONDS: u64 = 180;
const MAX_OCR_INPUT_BYTES: u64 = 20 * 1024 * 1024;
const PDF_PAGE_FOOTER_HEIGHT: f64 = 32.0;
const PDF_PAGE_FOOTER_FONT_SIZE: f64 = 11.0;
const PDF_PAGE_FOOTER_BASELINE_OFFSET: f64 = 10.0;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct GlmOcrConfig {
    pub api_url: String,
    pub api_key: String,
    pub model: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct OcrConfig {
    pub glm: Option<GlmOcrConfig>,
    pub baidu: Option<BaiduOcrConfig>,
    #[serde(default)]
    pub accepted_backends: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentReadResult {
    pub markdown: String,
    pub used_ocr: bool,
    pub complete: bool,
    #[serde(default)]
    pub warnings: Vec<String>,
    #[serde(default)]
    pub ocr_backends: Vec<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DocumentReadProgressPayload {
    request_id: String,
    stage: String,
    message: String,
}

#[derive(Default)]
pub struct DocumentCancelState {
    cancelled: Mutex<HashSet<String>>,
}

impl DocumentCancelState {
    fn cancel(&self, request_id: &str) {
        if let Ok(mut cancelled) = self.cancelled.lock() {
            cancelled.insert(request_id.to_string());
        }
    }

    fn clear(&self, request_id: &str) {
        if let Ok(mut cancelled) = self.cancelled.lock() {
            cancelled.remove(request_id);
        }
    }

    fn is_cancelled(&self, request_id: &str) -> bool {
        self.cancelled
            .lock()
            .map(|cancelled| cancelled.contains(request_id))
            .unwrap_or(false)
    }
}

#[derive(Debug, Deserialize)]
struct GlmOcrResponse {
    md_results: Option<String>,
    markdown_result: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum OcrFailureKind {
    Aborted,
    Transient,
    Permanent,
}

#[derive(Debug)]
struct OcrFailure {
    kind: OcrFailureKind,
    message: String,
}

impl OcrFailure {
    fn new(kind: OcrFailureKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }

    fn aborted() -> Self {
        Self::new(OcrFailureKind::Aborted, "ABORTED: aborted")
    }
}

#[derive(Debug)]
struct PdfOcrOutput {
    pages: BTreeMap<u32, String>,
    backend: String,
    warning: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildEvidencePrintPdfSkippedFile {
    pub path: String,
    pub reason: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildEvidencePrintPdfResult {
    pub output_path: String,
    pub included_count: usize,
    pub total_pages: usize,
    #[serde(default)]
    pub skipped_files: Vec<BuildEvidencePrintPdfSkippedFile>,
}

#[tauri::command]
pub async fn read_document_as_markdown(
    window: WebviewWindow,
    cancel_state: State<'_, DocumentCancelState>,
    path: String,
    case_path: Option<String>,
    request_id: Option<String>,
    ocr_config: Option<OcrConfig>,
    prefer_ocr: Option<bool>,
) -> Result<DocumentReadResult, String> {
    let request_id = request_id
        .unwrap_or_else(|| format!("document-read-{}", chrono::Utc::now().timestamp_millis()));
    let result = read_document_as_markdown_impl(
        &window,
        &cancel_state,
        path,
        case_path,
        &request_id,
        ocr_config,
        prefer_ocr,
    )
    .await;
    cancel_state.clear(&request_id);
    result
}

#[tauri::command]
pub fn cancel_document_read(
    state: State<'_, DocumentCancelState>,
    request_id: String,
) -> Result<(), String> {
    state.cancel(&request_id);
    Ok(())
}

async fn read_document_as_markdown_impl(
    window: &WebviewWindow,
    cancel_state: &DocumentCancelState,
    path: String,
    case_path: Option<String>,
    request_id: &str,
    ocr_config: Option<OcrConfig>,
    prefer_ocr: Option<bool>,
) -> Result<DocumentReadResult, String> {
    let file_path = Path::new(&path);
    if !file_path.exists() {
        return Err(format!("FILE_IO: 文件不存在：{}", path));
    }
    if !file_path.is_file() {
        return Err(format!("FILE_IO: 路径不是文件：{}", path));
    }

    check_document_cancelled(cancel_state, request_id)?;
    let ext = extension(file_path);
    let prefer_ocr = prefer_ocr.unwrap_or(false);

    match ext.as_str() {
        "docx" => {
            if prefer_ocr {
                let config = require_ocr_config(ocr_config)?;
                perform_ocr_file(
                    window,
                    cancel_state,
                    request_id,
                    path,
                    &config,
                    "正在提交 DOCX 进行 OCR...",
                )
                .await
            } else {
                read_docx_as_markdown(window, cancel_state, request_id, path).await
            }
        }
        "pdf" => {
            read_pdf_as_markdown(
                window,
                cancel_state,
                request_id,
                path,
                case_path,
                ocr_config,
                prefer_ocr,
                None,
            )
            .await
        }
        ext if is_image_extension(ext) => {
            let config = require_ocr_config(ocr_config)?;
            perform_ocr_file(
                window,
                cancel_state,
                request_id,
                path,
                &config,
                "正在提交图片进行 OCR...",
            )
            .await
        }
        _ => Err(format!(
            "UNSUPPORTED_FORMAT: 暂不支持 .{} 格式{}",
            ext,
            legacy_office_conversion_hint(&ext),
        )),
    }
}

/// 把旧版 Office / 私有格式映射成「请另存为 ...」建议，附加到错误尾部。
/// 前端 `splitDetailHint` 会识别 `|| hint: ...` 段，渲染为灰色辅助行。
fn legacy_office_conversion_hint(ext: &str) -> String {
    let suggestion = match ext {
        "doc" | "dot" => "请用 Word 或 WPS 将文件「另存为 .docx」后再试。",
        "ppt" | "pps" => "请用 PowerPoint 或 WPS 将文件「另存为 .pptx」后再试。",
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

async fn read_docx_as_markdown(
    window: &WebviewWindow,
    cancel_state: &DocumentCancelState,
    request_id: &str,
    path: String,
) -> Result<DocumentReadResult, String> {
    check_document_cancelled(cancel_state, request_id)?;
    emit_progress(
        window,
        request_id,
        "docx-structured",
        "正在解析 DOCX 正文结构...",
    );
    let markdown = extract_structured_markdown(path)
        .await
        .map_err(|error| format!("FILE_IO: DOCX 结构化解析失败：{}", error))?;
    check_document_cancelled(cancel_state, request_id)?;

    if !has_usable_markdown(&markdown) {
        return Err(
            "FILE_IO: DOCX 未提取到可用正文 || hint: 请检查文件是否损坏，或版式是否超出当前结构化解析范围。"
                .to_string(),
        );
    }

    emit_progress(window, request_id, "completed", "DOCX 结构化解析完成。");
    Ok(DocumentReadResult {
        markdown,
        used_ocr: false,
        complete: true,
        warnings: Vec::new(),
        ocr_backends: Vec::new(),
    })
}

async fn read_pdf_as_markdown(
    window: &WebviewWindow,
    cancel_state: &DocumentCancelState,
    request_id: &str,
    path: String,
    case_path: Option<String>,
    ocr_config: Option<OcrConfig>,
    prefer_ocr: bool,
    page_range: Option<(u32, u32)>,
) -> Result<DocumentReadResult, String> {
    check_document_cancelled(cancel_state, request_id)?;
    emit_progress(
        window,
        request_id,
        "pdf-text-layer",
        "正在使用 oxidize-pdf 检查 PDF 页结构和文字层...",
    );

    let page_count_path = path.clone();
    let page_count = tauri::async_runtime::spawn_blocking(move || {
        get_oxidize_pdf_page_count(Path::new(&page_count_path))
    })
    .await
    .map_err(|error| format!("FILE_IO: PDF 页数读取线程失败：{}", error))??;
    if page_count == 0 {
        return Err("FILE_IO: PDF 没有可读取页面。".to_string());
    }
    let best_effort = page_range.is_some();
    let (first_page, last_page) = page_range.unwrap_or((1, page_count));
    if first_page == 0 || last_page < first_page || last_page > page_count {
        return Err(format!(
            "INVALID_PAGE_RANGE: PDF 共 {} 页，请求范围为 {}-{} 页。",
            page_count, first_page, last_page
        ));
    }
    let requested_page_count = last_page - first_page + 1;

    let checkpoint_path_source = path.clone();
    let checkpoint_case_path = case_path.clone();
    let accepted_ocr_backends = ocr_config
        .as_ref()
        .map(|config| config.accepted_backends.clone())
        .unwrap_or_default();
    let (checkpoint_path, mut checkpoint) = tauri::async_runtime::spawn_blocking(move || {
        load_pdf_checkpoint(
            checkpoint_case_path.as_deref().map(Path::new),
            Path::new(&checkpoint_path_source),
            page_count,
            &accepted_ocr_backends,
        )
    })
    .await
    .map_err(|error| format!("FILE_IO: 大 PDF 检查点读取线程失败：{}", error))??;
    let mut warnings = Vec::new();
    if prefer_ocr {
        checkpoint.pages.retain(|page_number, page| {
            !(*page_number >= first_page && *page_number <= last_page)
                || page.source == PdfPageTextSource::Ocr
        });
    }

    if !prefer_ocr {
        let native_pending = (first_page..=last_page)
            .filter(|page_number| !checkpoint.pages.contains_key(page_number))
            .collect::<Vec<_>>();
        let total_batches = native_pending.len().div_ceil(PDF_PAGE_BATCH_SIZE);
        for (batch_index, pages) in native_pending.chunks(PDF_PAGE_BATCH_SIZE).enumerate() {
            check_document_cancelled(cancel_state, request_id)?;
            emit_progress(
                window,
                request_id,
                "pdf-native-pages",
                &format!(
                    "正在检查 PDF 文字层：第 {}-{} 页（批次 {}/{}）...",
                    pages.first().copied().unwrap_or(1),
                    pages.last().copied().unwrap_or(1),
                    batch_index + 1,
                    total_batches.max(1),
                ),
            );
            let source_path = path.clone();
            let pages = pages.to_vec();
            let extracted = tauri::async_runtime::spawn_blocking(move || {
                extract_native_page_batch(Path::new(&source_path), &pages)
            })
            .await
            .map_err(|error| format!("FILE_IO: PDF 分页解析线程失败：{}", error))??;
            for page in extracted {
                if page.truncated {
                    warnings.push(format!(
                        "PDF 第 {} 页文字层超过单页安全预算，已截断原生提取。",
                        page.page_number
                    ));
                }
                if page.usable {
                    checkpoint.pages.insert(
                        page.page_number,
                        PdfPageCheckpoint {
                            text: page.text,
                            source: PdfPageTextSource::Native,
                            ocr_backend: None,
                        },
                    );
                }
            }
            let checkpoint_path = checkpoint_path.clone();
            let checkpoint_snapshot = checkpoint.clone();
            tauri::async_runtime::spawn_blocking(move || {
                save_pdf_checkpoint(checkpoint_path.as_deref(), &checkpoint_snapshot)
            })
            .await
            .map_err(|error| format!("FILE_IO: 大 PDF 检查点写入线程失败：{}", error))??;
        }
    }

    let mut ocr_pending = (first_page..=last_page)
        .filter(|page_number| !checkpoint.pages.contains_key(page_number))
        .collect::<Vec<_>>();
    if !ocr_pending.is_empty() {
        let config = match ocr_config {
            Some(config) => Some(require_ocr_config(Some(config))?),
            None if prefer_ocr => return Err(require_ocr_config(None).unwrap_err()),
            None => None,
        };

        if let Some(config) = config {
            let total_windows = ocr_pending.len().div_ceil(PDF_PAGE_BATCH_SIZE);
            for (window_index, page_window) in
                ocr_pending.clone().chunks(PDF_PAGE_BATCH_SIZE).enumerate()
            {
                check_document_cancelled(cancel_state, request_id)?;
                emit_progress(
                    window,
                    request_id,
                    "pdf-ocr-prepare",
                    &format!(
                        "正在提取扫描页并生成 OCR 批次：第 {}-{} 页（窗口 {}/{}）...",
                        page_window.first().copied().unwrap_or(1),
                        page_window.last().copied().unwrap_or(1),
                        window_index + 1,
                        total_windows.max(1),
                    ),
                );
                let source_path = path.clone();
                let page_window = page_window.to_vec();
                let build_result = tauri::async_runtime::spawn_blocking(move || {
                    build_pdf_ocr_batches(Path::new(&source_path), &page_window)
                })
                .await
                .map_err(|error| format!("FILE_IO: OCR 批次生成线程失败：{}", error))??;
                for (page_number, reason) in build_result.skipped_pages {
                    warnings.push(format!("PDF 第 {} 页：{}", page_number, reason));
                }

                for batch in build_result.batches {
                    check_document_cancelled(cancel_state, request_id)?;
                    let page_label = if batch.pages.len() == 1 {
                        format!("第 {} 页", batch.pages[0])
                    } else {
                        format!(
                            "第 {}-{} 页",
                            batch.pages.first().copied().unwrap_or(1),
                            batch.pages.last().copied().unwrap_or(1),
                        )
                    };
                    let output = match perform_pdf_ocr_batch(
                        window,
                        cancel_state,
                        request_id,
                        &path,
                        batch.bytes,
                        &batch.pages,
                        &config,
                        &format!("正在识别 PDF {}...", page_label),
                    )
                    .await
                    {
                        Ok(output) => output,
                        Err(error) if error.starts_with("ABORTED:") => return Err(error),
                        Err(error) if best_effort => {
                            warnings.push(format!(
                                "PDF {} OCR 未完成，本次返回已写入 checkpoint 的页面：{}",
                                page_label, error
                            ));
                            continue;
                        }
                        Err(error) => return Err(error),
                    };
                    if let Some(warning) = output.warning {
                        warnings.push(warning);
                    }
                    for (page_number, text) in output.pages {
                        checkpoint.pages.insert(
                            page_number,
                            PdfPageCheckpoint {
                                text,
                                source: PdfPageTextSource::Ocr,
                                ocr_backend: Some(output.backend.clone()),
                            },
                        );
                    }

                    let missing = batch
                        .pages
                        .iter()
                        .copied()
                        .filter(|page_number| !checkpoint.pages.contains_key(page_number))
                        .collect::<Vec<_>>();
                    if best_effort && !missing.is_empty() {
                        warnings.push(format!(
                            "OCR 批次未返回第 {} 页的稳定页边界；聊天读取不在同一轮继续单页重试。",
                            missing
                                .iter()
                                .map(u32::to_string)
                                .collect::<Vec<_>>()
                                .join("、")
                        ));
                    } else {
                        for page_number in missing {
                            check_document_cancelled(cancel_state, request_id)?;
                            emit_progress(
                                window,
                                request_id,
                                "pdf-ocr-retry",
                                &format!(
                                    "OCR 批次未保留第 {} 页边界，正在单页重试...",
                                    page_number
                                ),
                            );
                            let source_path = path.clone();
                            let retry = tauri::async_runtime::spawn_blocking(move || {
                                build_pdf_ocr_batches(Path::new(&source_path), &[page_number])
                            })
                            .await
                            .map_err(|error| {
                                format!("FILE_IO: 单页 OCR 输入生成线程失败：{}", error)
                            })??;
                            let Some(single_batch) = retry.batches.into_iter().next() else {
                                warnings
                                    .push(format!("PDF 第 {} 页未能生成 OCR 输入。", page_number));
                                continue;
                            };
                            let retry_output = perform_pdf_ocr_batch(
                                window,
                                cancel_state,
                                request_id,
                                &path,
                                single_batch.bytes,
                                &[page_number],
                                &config,
                                &format!("正在重新识别 PDF 第 {} 页...", page_number),
                            )
                            .await?;
                            if let Some(warning) = retry_output.warning {
                                warnings.push(warning);
                            }
                            let text = retry_output
                                .pages
                                .get(&page_number)
                                .cloned()
                                .unwrap_or_default();
                            if !text.is_empty() {
                                checkpoint.pages.insert(
                                    page_number,
                                    PdfPageCheckpoint {
                                        text,
                                        source: PdfPageTextSource::Ocr,
                                        ocr_backend: Some(retry_output.backend),
                                    },
                                );
                            }
                        }
                    }

                    let checkpoint_path = checkpoint_path.clone();
                    let checkpoint_snapshot = checkpoint.clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        save_pdf_checkpoint(checkpoint_path.as_deref(), &checkpoint_snapshot)
                    })
                    .await
                    .map_err(|error| format!("FILE_IO: OCR 检查点写入线程失败：{}", error))??;
                }
            }
        } else {
            warnings.push(format!(
                "共有 {} 页未检测到可靠文字层，当前未启用 OCR。",
                ocr_pending.len()
            ));
        }
    }

    ocr_pending.retain(|page_number| !checkpoint.pages.contains_key(page_number));
    if !ocr_pending.is_empty() {
        warnings.push(format!(
            "仍有 {} 页未完成正文提取：{}{}",
            ocr_pending.len(),
            ocr_pending
                .iter()
                .take(12)
                .map(u32::to_string)
                .collect::<Vec<_>>()
                .join("、"),
            if ocr_pending.len() > 12 { "……" } else { "" },
        ));
    }

    let page_text = checkpoint
        .pages
        .iter()
        .map(|(page_number, page)| (*page_number, page.text.clone()))
        .collect::<BTreeMap<_, _>>();
    let markdown = render_pdf_page_range_markdown(first_page, last_page, &page_text, true);
    let used_ocr = checkpoint.pages.iter().any(|(page_number, page)| {
        *page_number >= first_page
            && *page_number <= last_page
            && page.source == PdfPageTextSource::Ocr
    });
    let mut ocr_backends = checkpoint
        .pages
        .iter()
        .filter(|(page_number, page)| {
            **page_number >= first_page
                && **page_number <= last_page
                && page.source == PdfPageTextSource::Ocr
        })
        .filter_map(|(_, page)| page.ocr_backend.clone())
        .collect::<Vec<_>>();
    ocr_backends.sort();
    ocr_backends.dedup();
    let complete = ocr_pending.is_empty();
    emit_progress(
        window,
        request_id,
        "completed",
        &format!(
            "PDF 分页处理完成：已提取 {}/{} 页。",
            requested_page_count - ocr_pending.len() as u32,
            requested_page_count
        ),
    );
    Ok(DocumentReadResult {
        markdown,
        used_ocr,
        complete,
        warnings,
        ocr_backends,
    })
}

#[tauri::command]
pub async fn read_pdf_pages_as_markdown(
    window: WebviewWindow,
    cancel_state: State<'_, DocumentCancelState>,
    path: String,
    case_path: Option<String>,
    start_page: u32,
    end_page: u32,
    request_id: Option<String>,
    ocr_config: Option<OcrConfig>,
    prefer_ocr: Option<bool>,
) -> Result<DocumentReadResult, String> {
    let request_id = request_id
        .unwrap_or_else(|| format!("pdf-pages-{}", chrono::Utc::now().timestamp_millis()));
    let result = read_pdf_as_markdown(
        &window,
        &cancel_state,
        &request_id,
        path,
        case_path,
        ocr_config,
        prefer_ocr.unwrap_or(false),
        Some((start_page, end_page)),
    )
    .await;
    cancel_state.clear(&request_id);
    result
}

async fn extract_structured_markdown(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || preprocess_file(path))
        .await
        .map_err(|error| format!("FILE_IO: 文档解析线程失败：{}", error))?
}

fn has_usable_markdown(markdown: &str) -> bool {
    let trimmed = markdown.trim();
    !trimmed.is_empty()
        && trimmed != "no preprocessing needed"
        && !is_extraction_placeholder(trimmed)
}

fn is_extraction_placeholder(markdown: &str) -> bool {
    matches!(
        markdown,
        "[Could not extract structured text from DOCX]"
            | "[Unsupported format]"
            | "[Could not extract text from this file]"
            | "[Could not extract data from spreadsheet]"
    )
}

fn validate_glm_ocr_config(config: GlmOcrConfig) -> Result<GlmOcrConfig, String> {
    let api_key = config.api_key.trim().to_string();
    if api_key.is_empty() {
        return Err("MISSING_CONFIG: 缺少 GLM-OCR API Key".to_string());
    }
    let api_url = if config.api_url.trim().is_empty() {
        DEFAULT_GLM_OCR_API_URL.to_string()
    } else {
        config.api_url.trim().to_string()
    };
    let parsed_url = reqwest::Url::parse(&api_url)
        .map_err(|_| "MISSING_CONFIG: GLM-OCR API 地址无效。".to_string())?;
    if parsed_url.scheme() != "https"
        || parsed_url.host_str() != Some("open.bigmodel.cn")
        || parsed_url.port_or_known_default() != Some(443)
        || !parsed_url.username().is_empty()
        || parsed_url.password().is_some()
    {
        return Err(
            "MISSING_CONFIG: GLM-OCR API 地址仅允许使用 https://open.bigmodel.cn 官方端点。"
                .to_string(),
        );
    }
    let model = if config.model.trim().is_empty() {
        DEFAULT_GLM_OCR_MODEL.to_string()
    } else {
        config.model.trim().to_string()
    };
    Ok(GlmOcrConfig {
        api_url,
        api_key,
        model,
    })
}

fn require_ocr_config(ocr_config: Option<OcrConfig>) -> Result<OcrConfig, String> {
    let mut config = ocr_config.ok_or_else(|| {
        "MISSING_CONFIG: 当前未启用 OCR || hint: 请在 LLM 设置中配置 GLM API Key 或百度 OCR AK/SK。"
            .to_string()
    })?;
    config.glm = config.glm.map(validate_glm_ocr_config).transpose()?;
    if config.glm.is_none() && config.baidu.is_none() {
        return Err(
            "MISSING_CONFIG: 当前未启用 OCR || hint: 请在 LLM 设置中配置 GLM API Key 或百度 OCR AK/SK。"
                .to_string(),
        );
    }
    if config.accepted_backends.is_empty() {
        config
            .accepted_backends
            .push(format!("glm:{}", DEFAULT_GLM_OCR_MODEL));
        if let Some(baidu) = &config.baidu {
            config
                .accepted_backends
                .push(baidu.mode.backend_id().to_string());
        }
    }
    Ok(config)
}

struct OcrFilePayload {
    bytes: Vec<u8>,
    file_name: String,
    mime_type: String,
}

async fn read_ocr_file(path: String) -> Result<OcrFilePayload, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file_path = Path::new(&path);
        let metadata = fs::metadata(file_path)
            .map_err(|error| format!("FILE_IO: 读取文件信息失败：{}", error))?;
        if metadata.len() > MAX_OCR_INPUT_BYTES {
            return Err(format!(
                "INPUT_TOO_HEAVY: OCR 文件大小为 {:.1} MB，超过 {:.1} MB 的安全上限 || hint: 请先拆分或压缩文件后重试。",
                metadata.len() as f64 / 1_048_576.0,
                MAX_OCR_INPUT_BYTES as f64 / 1_048_576.0,
            ));
        }
        let bytes = fs::read(file_path)
            .map_err(|error| format!("FILE_IO: 读取文件失败：{}", error))?;
        let mime_type = match extension(file_path).as_str() {
            "pdf" => "application/pdf",
            "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "jpg" | "jpeg" => "image/jpeg",
            "png" => "image/png",
            _ => "application/octet-stream",
        }
        .to_string();
        let file_name = file_path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("document")
            .to_string();
        Ok(OcrFilePayload {
            bytes,
            file_name,
            mime_type,
        })
    })
    .await
    .map_err(|error| format!("FILE_IO: 文件读取线程失败：{}", error))?
}

async fn perform_ocr_file(
    window: &WebviewWindow,
    cancel_state: &DocumentCancelState,
    request_id: &str,
    path: String,
    config: &OcrConfig,
    start_message: &str,
) -> Result<DocumentReadResult, String> {
    check_document_cancelled(cancel_state, request_id)?;
    emit_progress(window, request_id, "ocr-start", start_message);
    let payload = read_ocr_file(path).await?;
    check_document_cancelled(cancel_state, request_id)?;
    let cancelled = || cancel_state.is_cancelled(request_id);
    if let Some(glm) = &config.glm {
        match request_glm_ocr_bytes(
            window,
            cancel_state,
            request_id,
            payload.bytes.clone(),
            &payload.mime_type,
            glm,
        )
        .await
        {
            Ok(markdown) => {
                emit_progress(window, request_id, "completed", "GLM-OCR 识别完成。");
                return Ok(DocumentReadResult {
                    markdown,
                    used_ocr: true,
                    complete: true,
                    warnings: Vec::new(),
                    ocr_backends: vec![format!("glm:{}", glm.model)],
                });
            }
            Err(error) if error.kind == OcrFailureKind::Aborted => return Err(error.message),
            Err(error) if error.kind == OcrFailureKind::Transient && config.baidu.is_some() => {
                emit_progress(
                    window,
                    request_id,
                    "ocr-fallback",
                    "GLM-OCR 暂时不可用，正在切换百度 OCR...",
                );
                let output = baidu_ocr::recognize(
                    config.baidu.as_ref().expect("checked above"),
                    &payload.bytes,
                    &payload.file_name,
                    &payload.mime_type,
                    None,
                    &cancelled,
                )
                .await
                .map_err(|baidu_error| {
                    if baidu_error.message.starts_with("ABORTED:") {
                        baidu_error.message
                    } else {
                        format!(
                            "UPSTREAM_FAILURE: GLM-OCR 失败：{}；百度 OCR fallback 失败：{}",
                            summarize_http_body(&error.message),
                            summarize_http_body(&baidu_error.message)
                        )
                    }
                })?;
                emit_progress(window, request_id, "completed", "百度 OCR 识别完成。");
                return Ok(DocumentReadResult {
                    markdown: output.markdown(),
                    used_ocr: true,
                    complete: true,
                    warnings: vec!["GLM-OCR 暂时不可用，本次已自动改用百度 OCR。".to_string()],
                    ocr_backends: vec![output.backend],
                });
            }
            Err(error) => return Err(error.message),
        }
    }

    let baidu = config.baidu.as_ref().ok_or_else(|| {
        "MISSING_CONFIG: 当前未配置可用 OCR 服务 || hint: 请配置 GLM API Key 或百度 OCR AK/SK。"
            .to_string()
    })?;
    emit_progress(
        window,
        request_id,
        "ocr-request",
        "正在等待百度 OCR 返回结果...",
    );
    let output = baidu_ocr::recognize(
        baidu,
        &payload.bytes,
        &payload.file_name,
        &payload.mime_type,
        None,
        &cancelled,
    )
    .await
    .map_err(|error| error.message)?;
    emit_progress(window, request_id, "completed", "百度 OCR 识别完成。");
    Ok(DocumentReadResult {
        markdown: output.markdown(),
        used_ocr: true,
        complete: true,
        warnings: Vec::new(),
        ocr_backends: vec![output.backend],
    })
}

async fn perform_baidu_pdf_batch(
    cancel_state: &DocumentCancelState,
    request_id: &str,
    source_path: &str,
    batch_bytes: &[u8],
    pages: &[u32],
    config: &BaiduOcrConfig,
) -> Result<BaiduOcrOutput, String> {
    let cancelled = || cancel_state.is_cancelled(request_id);
    if config.mode == BaiduOcrMode::DocumentParse {
        return baidu_ocr::recognize(
            config,
            batch_bytes,
            "ocr-batch.pdf",
            "application/pdf",
            Some(pages),
            &cancelled,
        )
        .await
        .map_err(|error| error.message);
    }

    let mut combined = BTreeMap::new();
    let mut backend = config.mode.backend_id().to_string();
    for page_number in pages {
        check_document_cancelled(cancel_state, request_id)?;
        let path = source_path.to_string();
        let page = *page_number;
        let single = tauri::async_runtime::spawn_blocking(move || {
            build_pdf_ocr_batches(Path::new(&path), &[page])
        })
        .await
        .map_err(|error| format!("FILE_IO: 百度单页 OCR 输入生成线程失败：{}", error))??;
        let single_batch =
            single.batches.into_iter().next().ok_or_else(|| {
                format!("FILE_IO: PDF 第 {} 页未能生成百度 OCR 输入。", page_number)
            })?;
        let output = baidu_ocr::recognize(
            config,
            &single_batch.bytes,
            &format!("page-{}.pdf", page_number),
            "application/pdf",
            Some(&[*page_number]),
            &cancelled,
        )
        .await
        .map_err(|error| error.message)?;
        backend = output.backend;
        combined.extend(output.pages);
    }
    Ok(BaiduOcrOutput {
        pages: combined,
        backend,
    })
}

async fn perform_pdf_ocr_batch(
    window: &WebviewWindow,
    cancel_state: &DocumentCancelState,
    request_id: &str,
    source_path: &str,
    bytes: Vec<u8>,
    pages: &[u32],
    config: &OcrConfig,
    start_message: &str,
) -> Result<PdfOcrOutput, String> {
    check_document_cancelled(cancel_state, request_id)?;
    emit_progress(window, request_id, "ocr-start", start_message);
    let baidu_fallback = config.baidu.as_ref();
    if let Some(glm) = &config.glm {
        match request_glm_ocr_bytes(
            window,
            cancel_state,
            request_id,
            bytes.clone(),
            "application/pdf",
            glm,
        )
        .await
        {
            Ok(markdown) => {
                let mut parsed = parse_ocr_batch_markdown(&markdown, pages);
                if parsed.is_empty() && pages.len() == 1 {
                    let text = normalize_page_text(&markdown);
                    if !text.is_empty() {
                        parsed.insert(pages[0], text);
                    }
                }
                return Ok(PdfOcrOutput {
                    pages: parsed,
                    backend: format!("glm:{}", glm.model),
                    warning: None,
                });
            }
            Err(error) if error.kind == OcrFailureKind::Aborted => return Err(error.message),
            Err(error) if error.kind == OcrFailureKind::Transient && baidu_fallback.is_some() => {
                emit_progress(
                    window,
                    request_id,
                    "ocr-fallback",
                    "GLM-OCR 暂时不可用，正在切换百度 OCR...",
                );
                let output = perform_baidu_pdf_batch(
                    cancel_state,
                    request_id,
                    source_path,
                    &bytes,
                    pages,
                    baidu_fallback.expect("checked above"),
                )
                .await
                .map_err(|baidu_error| {
                    if baidu_error.starts_with("ABORTED:") {
                        baidu_error
                    } else {
                        format!(
                            "UPSTREAM_FAILURE: GLM-OCR 失败：{}；百度 OCR fallback 失败：{}",
                            summarize_http_body(&error.message),
                            summarize_http_body(&baidu_error)
                        )
                    }
                })?;
                return Ok(PdfOcrOutput {
                    pages: output.pages,
                    backend: output.backend,
                    warning: Some("GLM-OCR 暂时不可用，本批次已自动改用百度 OCR。".to_string()),
                });
            }
            Err(error) => return Err(error.message),
        }
    }

    let baidu = baidu_fallback.ok_or_else(|| {
        "MISSING_CONFIG: 当前未配置可用 OCR 服务 || hint: 请配置 GLM API Key 或百度 OCR AK/SK。"
            .to_string()
    })?;
    let output =
        perform_baidu_pdf_batch(cancel_state, request_id, source_path, &bytes, pages, baidu)
            .await?;
    Ok(PdfOcrOutput {
        pages: output.pages,
        backend: output.backend,
        warning: None,
    })
}

async fn request_glm_ocr_bytes(
    window: &WebviewWindow,
    cancel_state: &DocumentCancelState,
    request_id: &str,
    bytes: Vec<u8>,
    mime_type: &str,
    config: &GlmOcrConfig,
) -> Result<String, OcrFailure> {
    check_document_cancelled(cancel_state, request_id).map_err(|_| OcrFailure::aborted())?;
    emit_progress(
        window,
        request_id,
        "ocr-encode",
        "正在编码文件并准备请求 GLM-OCR...",
    );
    let mime_type = mime_type.to_string();
    let data_uri = tauri::async_runtime::spawn_blocking(move || {
        format!("data:{};base64,{}", mime_type, STANDARD.encode(bytes))
    })
    .await
    .map_err(|error| {
        OcrFailure::new(
            OcrFailureKind::Permanent,
            format!("FILE_IO: OCR 编码线程失败：{}", error),
        )
    })?;
    check_document_cancelled(cancel_state, request_id).map_err(|_| OcrFailure::aborted())?;
    emit_progress(
        window,
        request_id,
        "ocr-request",
        "文件已提交，正在等待 GLM-OCR 返回结果...",
    );

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(OCR_CONNECT_TIMEOUT_SECONDS))
        .timeout(Duration::from_secs(OCR_REQUEST_TIMEOUT_SECONDS))
        .build()
        .map_err(|error| {
            OcrFailure::new(
                OcrFailureKind::Transient,
                format!("UPSTREAM_FAILURE: 创建 GLM-OCR HTTP 客户端失败：{}", error),
            )
        })?;

    let request = client
        .post(&config.api_url)
        .bearer_auth(&config.api_key)
        .json(&json!({
            "model": config.model,
            "file": data_uri,
        }))
        .send();

    let response = tokio::select! {
        response = request => response.map_err(glm_request_error)?,
        _ = wait_until_document_cancelled(cancel_state, request_id) => return Err(OcrFailure::aborted()),
    };
    check_document_cancelled(cancel_state, request_id).map_err(|_| OcrFailure::aborted())?;

    if !response.status().is_success() {
        let status = response.status();
        let body = tokio::select! {
            body = response.text() => body.unwrap_or_default(),
            _ = wait_until_document_cancelled(cancel_state, request_id) => return Err(OcrFailure::aborted()),
        };
        return Err(glm_http_error(status, &body));
    }

    let payload: GlmOcrResponse = tokio::select! {
        payload = response.json() => payload.map_err(|error| {
            OcrFailure::new(
                OcrFailureKind::Transient,
                format!("UPSTREAM_FAILURE: 解析 GLM-OCR 响应失败：{}", error),
            )
        })?,
        _ = wait_until_document_cancelled(cancel_state, request_id) => return Err(OcrFailure::aborted()),
    };
    check_document_cancelled(cancel_state, request_id).map_err(|_| OcrFailure::aborted())?;

    let markdown = payload
        .md_results
        .filter(|value| !value.trim().is_empty())
        .or(payload.markdown_result)
        .unwrap_or_default()
        .trim()
        .to_string();

    if markdown.is_empty() {
        return Err(OcrFailure::new(
            OcrFailureKind::Transient,
            "UPSTREAM_FAILURE: GLM-OCR 未返回可用文本。",
        ));
    }

    Ok(markdown)
}

fn glm_request_error(error: reqwest::Error) -> OcrFailure {
    if error.is_timeout() {
        return OcrFailure::new(
            OcrFailureKind::Transient,
            format!(
                "UPSTREAM_FAILURE: GLM-OCR 请求超时（{} 秒）|| hint: 正在尝试备用 OCR。",
                OCR_REQUEST_TIMEOUT_SECONDS
            ),
        );
    }
    if error.is_connect() {
        return OcrFailure::new(
            OcrFailureKind::Transient,
            "UPSTREAM_FAILURE: 无法连接到 GLM-OCR 服务",
        );
    }
    OcrFailure::new(
        OcrFailureKind::Transient,
        format!("UPSTREAM_FAILURE: GLM-OCR 请求失败：{}", error),
    )
}

fn glm_http_error(status: reqwest::StatusCode, body: &str) -> OcrFailure {
    let normalized = body.to_ascii_lowercase();
    let rate_limited = status == reqwest::StatusCode::TOO_MANY_REQUESTS
        || normalized.contains("rate limit")
        || normalized.contains("too many requests")
        || normalized.contains("限流")
        || normalized.contains("限速")
        || normalized.contains("频率")
        || normalized.contains("并发");
    let transient = rate_limited
        || status == reqwest::StatusCode::REQUEST_TIMEOUT
        || status.as_u16() == 425
        || status.is_server_error();
    OcrFailure::new(
        if transient {
            OcrFailureKind::Transient
        } else {
            OcrFailureKind::Permanent
        },
        format!(
            "UPSTREAM_FAILURE: GLM-OCR 请求失败（HTTP {}）：{}",
            status.as_u16(),
            summarize_http_body(body),
        ),
    )
}

fn check_document_cancelled(
    cancel_state: &DocumentCancelState,
    request_id: &str,
) -> Result<(), String> {
    if cancel_state.is_cancelled(request_id) {
        return Err("ABORTED: aborted".to_string());
    }

    Ok(())
}

async fn wait_until_document_cancelled(cancel_state: &DocumentCancelState, request_id: &str) {
    loop {
        if cancel_state.is_cancelled(request_id) {
            return;
        }

        tokio::time::sleep(Duration::from_millis(150)).await;
    }
}

fn summarize_http_body(body: &str) -> String {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return "上游服务未返回错误详情。".to_string();
    }

    let shortened: String = trimmed.chars().take(240).collect();
    if trimmed.chars().count() > 240 {
        format!("{}...", shortened)
    } else {
        shortened
    }
}

fn emit_progress(window: &WebviewWindow, request_id: &str, stage: &str, message: &str) {
    let _ = window.emit(
        DOCUMENT_READ_PROGRESS_EVENT,
        DocumentReadProgressPayload {
            request_id: request_id.to_string(),
            stage: stage.to_string(),
            message: message.to_string(),
        },
    );
}

#[tauri::command]
pub async fn get_pdf_page_count(path: String) -> Result<u32, String> {
    let file_path = Path::new(&path);
    let ext = extension(file_path);
    if ext != "pdf" {
        return Ok(1);
    }

    tauri::async_runtime::spawn_blocking(move || get_oxidize_pdf_page_count(Path::new(&path)))
        .await
        .map_err(|error| format!("FILE_IO: PDF 页数读取线程失败：{}", error))?
}

#[tauri::command]
pub async fn build_evidence_print_pdf(
    input_paths: Vec<String>,
    output_path: String,
) -> Result<BuildEvidencePrintPdfResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        build_evidence_print_pdf_sync(input_paths, output_path)
    })
    .await
    .map_err(|error| format!("FILE_IO: 装册 PDF 生成线程失败：{}", error))?
}

fn build_evidence_print_pdf_sync(
    input_paths: Vec<String>,
    output_path: String,
) -> Result<BuildEvidencePrintPdfResult, String> {
    let mut documents = Vec::new();
    let mut skipped_files = Vec::new();

    for path in input_paths {
        let file_path = Path::new(&path);
        let ext = extension(file_path);

        match ext.as_str() {
            "pdf" => match Document::load(file_path) {
                Ok(document) => documents.push(document),
                Err(error) => skipped_files.push(BuildEvidencePrintPdfSkippedFile {
                    path,
                    reason: format!("FILE_IO: 解析 PDF 失败：{}", error),
                }),
            },
            ext if is_image_extension(ext) => match build_image_pdf_document(&path) {
                Ok(document) => documents.push(document),
                Err(error) => skipped_files.push(BuildEvidencePrintPdfSkippedFile {
                    path,
                    reason: error,
                }),
            },
            _ => skipped_files.push(BuildEvidencePrintPdfSkippedFile {
                path,
                reason: "FILE_IO: 暂不支持该类型直接装册。".to_string(),
            }),
        }
    }

    if !skipped_files.is_empty() {
        let details = skipped_files
            .iter()
            .take(8)
            .map(|file| format!("{}（{}）", file.path, file.reason))
            .collect::<Vec<_>>()
            .join("；");
        return Err(format!(
            "FILE_IO: 有 {} 个证据文件无法装册，已取消生成：{}",
            skipped_files.len(),
            details
        ));
    }

    if documents.is_empty() {
        return Err("FILE_IO: 当前没有可生成装册 PDF 的 PDF 或图片文件。".to_string());
    }

    let included_count = documents.len();
    let mut document = merge_pdf_documents(documents)?;
    add_pdf_page_numbers(&mut document)?;
    let total_pages = document.get_pages().len();

    let mut output_bytes = Vec::new();
    document
        .save_to(&mut output_bytes)
        .map_err(|error| format!("FILE_IO: 序列化装册 PDF 失败：{}", error))?;
    atomic_write_bytes(Path::new(&output_path), &output_bytes, false, false)?;

    Ok(BuildEvidencePrintPdfResult {
        output_path,
        included_count,
        total_pages,
        skipped_files,
    })
}

fn build_image_pdf_document(path: &str) -> Result<Document, String> {
    const PAGE_WIDTH: f32 = 595.0;
    const PAGE_HEIGHT: f32 = 842.0;
    const PAGE_MARGIN: f32 = 24.0;

    let mut document = Document::with_version("1.5");
    let pages_id = document.new_object_id();
    let content_id = document.add_object(Stream::new(dictionary! {}, Vec::new()));
    let page_id = document.add_object(dictionary! {
        "Type" => "Page",
        "Parent" => pages_id,
        "Contents" => content_id,
        "MediaBox" => vec![0.into(), 0.into(), PAGE_WIDTH.into(), PAGE_HEIGHT.into()],
    });

    document.objects.insert(
        pages_id,
        Object::Dictionary(dictionary! {
            "Type" => "Pages",
            "Kids" => vec![page_id.into()],
            "Count" => 1,
        }),
    );

    let catalog_id = document.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_id,
    });
    document.trailer.set("Root", catalog_id);

    let image =
        xobject::image(path).map_err(|error| format!("FILE_IO: 读取图片失败：{}", error))?;
    let image_width = image
        .dict
        .get(b"Width")
        .and_then(Object::as_i64)
        .map_err(|error| format!("FILE_IO: 读取图片宽度失败：{}", error))?
        as f32;
    let image_height = image
        .dict
        .get(b"Height")
        .and_then(Object::as_i64)
        .map_err(|error| format!("FILE_IO: 读取图片高度失败：{}", error))?
        as f32;

    if image_width <= 0.0 || image_height <= 0.0 {
        return Err("FILE_IO: 图片尺寸无效，无法装册。".to_string());
    }

    let (position, size) = fit_image_into_page(
        image_width,
        image_height,
        PAGE_WIDTH,
        PAGE_HEIGHT,
        PAGE_MARGIN,
    );

    document
        .insert_image(page_id, image, position, size)
        .map_err(|error| format!("FILE_IO: 写入图片页失败：{}", error))?;
    document.compress();

    Ok(document)
}

fn fit_image_into_page(
    image_width: f32,
    image_height: f32,
    page_width: f32,
    page_height: f32,
    margin: f32,
) -> ((f32, f32), (f32, f32)) {
    let max_width = (page_width - margin * 2.0).max(1.0);
    let max_height = (page_height - margin * 2.0).max(1.0);
    let scale = (max_width / image_width)
        .min(max_height / image_height)
        .min(1.0);
    let target_width = image_width * scale;
    let target_height = image_height * scale;
    let x = (page_width - target_width) / 2.0;
    let y = (page_height - target_height) / 2.0;

    ((x, y), (target_width, target_height))
}

fn add_pdf_page_numbers(document: &mut Document) -> Result<(), String> {
    let font_name = b"PgNumF1".to_vec();
    let font_id = document.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica",
    });
    let page_ids = document.get_pages().into_values().collect::<Vec<_>>();
    let total_pages = page_ids.len();

    for (index, page_id) in page_ids.iter().enumerate() {
        ensure_page_font_resource(document, *page_id, font_id, &font_name)?;

        let (left, bottom, right, _) =
            expand_page_for_footer(document, *page_id, PDF_PAGE_FOOTER_HEIGHT)?;
        let page_width = right - left;
        let page_label = format!("{} / {}", index + 1, total_pages);
        let label_width = estimate_footer_label_width(&page_label, PDF_PAGE_FOOTER_FONT_SIZE);
        let x = left + ((page_width - label_width) / 2.0).max(0.0);
        let y = bottom + PDF_PAGE_FOOTER_BASELINE_OFFSET;
        let footer_content = Content {
            operations: vec![
                Operation::new("BT", vec![]),
                Operation::new(
                    "Tf",
                    vec![
                        Object::Name(font_name.clone()),
                        Object::Real(PDF_PAGE_FOOTER_FONT_SIZE as f32),
                    ],
                ),
                Operation::new("Td", vec![Object::Real(x as f32), Object::Real(y as f32)]),
                Operation::new("Tj", vec![Object::string_literal(page_label)]),
                Operation::new("ET", vec![]),
            ],
        }
        .encode()
        .map_err(|error| format!("FILE_IO: 生成页脚内容失败：{}", error))?;
        let footer_content_id = document.add_object(Object::Stream(Stream::new(
            Dictionary::new(),
            footer_content,
        )));
        wrap_page_contents_for_footer(
            document,
            *page_id,
            PDF_PAGE_FOOTER_HEIGHT,
            footer_content_id,
        )?;
    }

    Ok(())
}

fn expand_page_for_footer(
    document: &mut Document,
    page_id: ObjectId,
    footer_height: f64,
) -> Result<(f64, f64, f64, f64), String> {
    let (left, bottom, right, top) = get_page_media_box(document, page_id)?;
    let expanded_top = top + footer_height.max(1.0);
    set_page_box(
        document,
        page_id,
        "MediaBox",
        left,
        bottom,
        right,
        expanded_top,
    )?;
    set_page_box(
        document,
        page_id,
        "CropBox",
        left,
        bottom,
        right,
        expanded_top,
    )?;
    Ok((left, bottom, right, expanded_top))
}

fn wrap_page_contents_for_footer(
    document: &mut Document,
    page_id: ObjectId,
    footer_height: f64,
    footer_content_id: ObjectId,
) -> Result<(), String> {
    let translate_content = Content {
        operations: vec![
            Operation::new("q", vec![]),
            Operation::new(
                "cm",
                vec![
                    1.into(),
                    0.into(),
                    0.into(),
                    1.into(),
                    Object::Real(0.0_f32),
                    Object::Real(footer_height as f32),
                ],
            ),
        ],
    }
    .encode()
    .map_err(|error| format!("FILE_IO: 生成正文平移内容失败：{}", error))?;
    let restore_content = Content {
        operations: vec![Operation::new("Q", vec![])],
    }
    .encode()
    .map_err(|error| format!("FILE_IO: 生成正文恢复内容失败：{}", error))?;

    let translate_id = document.add_object(Object::Stream(Stream::new(
        Dictionary::new(),
        translate_content,
    )));
    let restore_id = document.add_object(Object::Stream(Stream::new(
        Dictionary::new(),
        restore_content,
    )));
    let existing_contents = collect_page_content_references(document, page_id)?;
    let mut wrapped_contents = Vec::with_capacity(existing_contents.len() + 3);
    wrapped_contents.push(Object::Reference(translate_id));
    wrapped_contents.extend(existing_contents.into_iter().map(Object::Reference));
    wrapped_contents.push(Object::Reference(restore_id));
    wrapped_contents.push(Object::Reference(footer_content_id));

    let page = document
        .get_dictionary_mut(page_id)
        .map_err(|error| format!("FILE_IO: 写入页面内容失败：{}", error))?;
    page.set("Contents", Object::Array(wrapped_contents));
    Ok(())
}

fn collect_page_content_references(
    document: &Document,
    page_id: ObjectId,
) -> Result<Vec<ObjectId>, String> {
    let page = document
        .get_dictionary(page_id)
        .map_err(|error| format!("FILE_IO: 读取页面内容失败：{}", error))?;

    match page.get(b"Contents") {
        Ok(Object::Reference(id)) => Ok(vec![*id]),
        Ok(Object::Array(items)) => items
            .iter()
            .map(|item| {
                item.as_reference()
                    .map_err(|error| format!("FILE_IO: 页面内容引用无效：{}", error))
            })
            .collect(),
        Err(_) => Ok(Vec::new()),
        Ok(_) => Ok(Vec::new()),
    }
}

fn set_page_box(
    document: &mut Document,
    page_id: ObjectId,
    box_name: &str,
    left: f64,
    bottom: f64,
    right: f64,
    top: f64,
) -> Result<(), String> {
    let page = document
        .get_dictionary_mut(page_id)
        .map_err(|error| format!("FILE_IO: 写入页面边界失败：{}", error))?;
    page.set(
        box_name,
        vec![
            Object::Real(left as f32),
            Object::Real(bottom as f32),
            Object::Real(right as f32),
            Object::Real(top as f32),
        ],
    );
    Ok(())
}

fn estimate_footer_label_width(text: &str, font_size: f64) -> f64 {
    text.chars()
        .map(|ch| match ch {
            '0'..='9' => font_size * 0.56,
            '/' => font_size * 0.32,
            ' ' => font_size * 0.28,
            _ => font_size,
        })
        .sum()
}

fn ensure_page_font_resource(
    document: &mut Document,
    page_id: ObjectId,
    font_id: ObjectId,
    font_name: &[u8],
) -> Result<(), String> {
    let local_resources = document
        .get_dictionary(page_id)
        .map_err(|error| format!("FILE_IO: 读取页面资源失败：{}", error))?
        .get(b"Resources")
        .ok()
        .cloned();

    match local_resources {
        Some(Object::Reference(resources_id)) => {
            insert_font_into_resource_dict(document, resources_id, font_id, font_name)
        }
        Some(Object::Dictionary(_)) => {
            insert_font_into_inline_page_resources(document, page_id, font_id, font_name)
        }
        _ => {
            let (_, resource_ids) = document
                .get_page_resources(page_id)
                .map_err(|error| format!("FILE_IO: 读取继承页面资源失败：{}", error))?;

            if let Some(resources_id) = resource_ids.first().copied() {
                insert_font_into_resource_dict(document, resources_id, font_id, font_name)
            } else {
                let page = document
                    .get_dictionary_mut(page_id)
                    .map_err(|error| format!("FILE_IO: 写入页面资源失败：{}", error))?;
                let mut fonts = Dictionary::new();
                fonts.set(font_name, Object::Reference(font_id));
                let mut resources = Dictionary::new();
                resources.set("Font", Object::Dictionary(fonts));
                page.set("Resources", Object::Dictionary(resources));
                Ok(())
            }
        }
    }
}

fn insert_font_into_resource_dict(
    document: &mut Document,
    resources_id: ObjectId,
    font_id: ObjectId,
    font_name: &[u8],
) -> Result<(), String> {
    let existing_font_object = document
        .get_dictionary(resources_id)
        .map_err(|error| format!("FILE_IO: 读取 PDF 资源字典失败：{}", error))?
        .get(b"Font")
        .ok()
        .cloned();

    match existing_font_object {
        Some(Object::Reference(fonts_id)) => {
            let fonts = document
                .get_dictionary_mut(fonts_id)
                .map_err(|error| format!("FILE_IO: 写入 PDF 字体资源失败：{}", error))?;
            fonts.set(font_name, Object::Reference(font_id));
            Ok(())
        }
        Some(Object::Dictionary(_)) => {
            let resources = document
                .get_dictionary_mut(resources_id)
                .map_err(|error| format!("FILE_IO: 写入 PDF 资源字典失败：{}", error))?;
            let fonts = resources
                .get_mut(b"Font")
                .map_err(|error| format!("FILE_IO: 读取 PDF 字体资源失败：{}", error))?
                .as_dict_mut()
                .map_err(|error| format!("FILE_IO: 字体资源格式无效：{}", error))?;
            fonts.set(font_name, Object::Reference(font_id));
            Ok(())
        }
        _ => {
            let resources = document
                .get_dictionary_mut(resources_id)
                .map_err(|error| format!("FILE_IO: 写入 PDF 资源字典失败：{}", error))?;
            let mut fonts = Dictionary::new();
            fonts.set(font_name, Object::Reference(font_id));
            resources.set("Font", Object::Dictionary(fonts));
            Ok(())
        }
    }
}

fn insert_font_into_inline_page_resources(
    document: &mut Document,
    page_id: ObjectId,
    font_id: ObjectId,
    font_name: &[u8],
) -> Result<(), String> {
    let existing_font_object = {
        let page = document
            .get_dictionary(page_id)
            .map_err(|error| format!("FILE_IO: 读取页面资源失败：{}", error))?;
        let resources = page
            .get(b"Resources")
            .map_err(|error| format!("FILE_IO: 读取页面资源失败：{}", error))?
            .as_dict()
            .map_err(|error| format!("FILE_IO: 页面资源格式无效：{}", error))?;

        resources.get(b"Font").ok().cloned()
    };

    match existing_font_object {
        Some(Object::Reference(fonts_id)) => {
            let fonts = document
                .get_dictionary_mut(fonts_id)
                .map_err(|error| format!("FILE_IO: 写入 PDF 字体资源失败：{}", error))?;
            fonts.set(font_name, Object::Reference(font_id));
            Ok(())
        }
        Some(Object::Dictionary(_)) => {
            let page = document
                .get_dictionary_mut(page_id)
                .map_err(|error| format!("FILE_IO: 写入页面资源失败：{}", error))?;
            let resources = page
                .get_mut(b"Resources")
                .map_err(|error| format!("FILE_IO: 读取页面资源失败：{}", error))?
                .as_dict_mut()
                .map_err(|error| format!("FILE_IO: 页面资源格式无效：{}", error))?;
            let fonts = resources
                .get_mut(b"Font")
                .map_err(|error| format!("FILE_IO: 读取页面字体资源失败：{}", error))?
                .as_dict_mut()
                .map_err(|error| format!("FILE_IO: 页面字体资源格式无效：{}", error))?;
            fonts.set(font_name, Object::Reference(font_id));
            Ok(())
        }
        _ => {
            let page = document
                .get_dictionary_mut(page_id)
                .map_err(|error| format!("FILE_IO: 写入页面资源失败：{}", error))?;
            let resources = page
                .get_mut(b"Resources")
                .map_err(|error| format!("FILE_IO: 读取页面资源失败：{}", error))?
                .as_dict_mut()
                .map_err(|error| format!("FILE_IO: 页面资源格式无效：{}", error))?;
            let mut fonts = Dictionary::new();
            fonts.set(font_name, Object::Reference(font_id));
            resources.set("Font", Object::Dictionary(fonts));
            Ok(())
        }
    }
}

fn get_page_media_box(
    document: &Document,
    page_id: ObjectId,
) -> Result<(f64, f64, f64, f64), String> {
    let mut current = Some(page_id);

    while let Some(object_id) = current {
        let page = document
            .get_dictionary(object_id)
            .map_err(|error| format!("FILE_IO: 读取页面尺寸失败：{}", error))?;

        if let Ok(media_box) = page.get(b"MediaBox").and_then(Object::as_array) {
            if media_box.len() == 4 {
                return Ok((
                    object_to_f64(&media_box[0])?,
                    object_to_f64(&media_box[1])?,
                    object_to_f64(&media_box[2])?,
                    object_to_f64(&media_box[3])?,
                ));
            }
        }

        current = page.get(b"Parent").and_then(Object::as_reference).ok();
    }

    Ok((0.0, 0.0, 595.0, 842.0))
}

fn object_to_f64(object: &Object) -> Result<f64, String> {
    match object {
        Object::Integer(value) => Ok(*value as f64),
        Object::Real(value) => Ok(*value as f64),
        _ => Err("FILE_IO: PDF 页面尺寸格式无效。".to_string()),
    }
}

fn merge_pdf_documents(documents: Vec<Document>) -> Result<Document, String> {
    let mut max_id = 1;
    let mut documents_pages = BTreeMap::new();
    let mut documents_objects = BTreeMap::new();
    let mut document = Document::with_version("1.5");

    for mut source in documents {
        source.renumber_objects_with(max_id);
        max_id = source.max_id + 1;

        let pages = source.get_pages();
        for (_, object_id) in pages {
            let object = source
                .get_object(object_id)
                .map_err(|error| format!("FILE_IO: 读取 PDF 页面失败：{}", error))?
                .to_owned();
            documents_pages.insert(object_id, object);
        }

        documents_objects.extend(source.objects);
    }

    let mut catalog_object: Option<(ObjectId, Object)> = None;
    let mut pages_object: Option<(ObjectId, Object)> = None;

    for (object_id, object) in documents_objects {
        match object.type_name().unwrap_or("") {
            "Catalog" => {
                catalog_object = Some((
                    catalog_object.map(|(id, _)| id).unwrap_or(object_id),
                    object,
                ));
            }
            "Pages" => {
                if let Ok(dictionary) = object.as_dict() {
                    let mut dictionary = dictionary.clone();
                    if let Some((_, ref old_object)) = pages_object {
                        if let Ok(old_dictionary) = old_object.as_dict() {
                            dictionary.extend(old_dictionary);
                        }
                    }

                    pages_object = Some((
                        pages_object.map(|(id, _)| id).unwrap_or(object_id),
                        Object::Dictionary(dictionary),
                    ));
                }
            }
            "Page" | "Outlines" | "Outline" => {}
            _ => {
                document.objects.insert(object_id, object);
            }
        }
    }

    let (pages_id, pages_object) =
        pages_object.ok_or_else(|| "FILE_IO: 装册 PDF 缺少 Pages 根节点。".to_string())?;
    let (catalog_id, catalog_object) =
        catalog_object.ok_or_else(|| "FILE_IO: 装册 PDF 缺少 Catalog 根节点。".to_string())?;

    let page_ids = documents_pages.keys().copied().collect::<Vec<_>>();

    for (object_id, object) in documents_pages {
        if let Ok(dictionary) = object.as_dict() {
            let mut dictionary = dictionary.clone();
            dictionary.set("Parent", pages_id);
            document
                .objects
                .insert(object_id, Object::Dictionary(dictionary));
        }
    }

    if let Ok(dictionary) = pages_object.as_dict() {
        let mut dictionary = dictionary.clone();
        dictionary.set("Count", page_ids.len() as u32);
        dictionary.set(
            "Kids",
            page_ids
                .into_iter()
                .map(Object::Reference)
                .collect::<Vec<_>>(),
        );
        document
            .objects
            .insert(pages_id, Object::Dictionary(dictionary));
    }

    if let Ok(dictionary) = catalog_object.as_dict() {
        let mut dictionary = dictionary.clone();
        dictionary.set("Pages", pages_id);
        dictionary.remove(b"Outlines");
        document
            .objects
            .insert(catalog_id, Object::Dictionary(dictionary));
    }

    document.trailer.set("Root", catalog_id);
    document.max_id = document
        .objects
        .keys()
        .map(|object_id| object_id.0)
        .max()
        .unwrap_or(0);
    document.renumber_objects();
    document.compress();

    Ok(document)
}

fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default()
        .to_lowercase()
}

fn is_image_extension(ext: &str) -> bool {
    matches!(ext, "jpg" | "jpeg" | "png")
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn write_blank_pdf(path: &Path) {
        let mut document = Document::with_version("1.5");
        let pages_id = document.new_object_id();
        let content_id = document.add_object(Stream::new(dictionary! {}, Vec::new()));
        let page_id = document.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "Contents" => content_id,
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
        });
        document.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => vec![page_id.into()],
                "Count" => 1,
            }),
        );
        let catalog_id = document.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => pages_id,
        });
        document.trailer.set("Root", catalog_id);
        document.save(path).expect("blank PDF should be written");
    }

    #[test]
    fn adds_footer_page_numbers_to_blank_pdf() {
        let mut document = Document::with_version("1.5");
        let pages_id = document.new_object_id();
        let content_id = document.add_object(Stream::new(dictionary! {}, Vec::new()));
        let page_id = document.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "Contents" => content_id,
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
        });

        document.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => vec![page_id.into()],
                "Count" => 1,
            }),
        );

        let catalog_id = document.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => pages_id,
        });
        document.trailer.set("Root", catalog_id);

        add_pdf_page_numbers(&mut document).expect("page numbers should be written");

        let page_contents = document.get_page_contents(page_id);
        assert!(page_contents.len() >= 4);
        let media_box =
            get_page_media_box(&document, page_id).expect("page size should be readable");
        assert_eq!(media_box.1, 0.0);
        assert_eq!(media_box.3, 842.0 + PDF_PAGE_FOOTER_HEIGHT);
        let extracted = document
            .extract_text(&[1])
            .expect("footer text should be extractable");
        assert!(extracted.contains("1 / 1"));
    }

    #[test]
    fn evidence_print_aborts_without_replacing_output_when_any_input_fails() {
        let directory = tempdir().expect("temporary directory");
        let valid_path = directory.path().join("valid.pdf");
        let missing_path = directory.path().join("missing.pdf");
        let output_path = directory.path().join("evidence-book.pdf");
        write_blank_pdf(&valid_path);
        fs::write(&output_path, b"previous complete output").expect("seed output");

        let result = build_evidence_print_pdf_sync(
            vec![
                valid_path.to_string_lossy().into_owned(),
                missing_path.to_string_lossy().into_owned(),
            ],
            output_path.to_string_lossy().into_owned(),
        );

        assert!(result.is_err());
        assert_eq!(
            fs::read(&output_path).expect("previous output should remain"),
            b"previous complete output"
        );
    }

    #[test]
    fn glm_rate_limits_and_server_errors_are_transient() {
        assert_eq!(
            glm_http_error(reqwest::StatusCode::TOO_MANY_REQUESTS, "rate limit").kind,
            OcrFailureKind::Transient
        );
        assert_eq!(
            glm_http_error(reqwest::StatusCode::SERVICE_UNAVAILABLE, "busy").kind,
            OcrFailureKind::Transient
        );
    }

    #[test]
    fn glm_auth_and_input_errors_do_not_trigger_fallback() {
        assert_eq!(
            glm_http_error(reqwest::StatusCode::UNAUTHORIZED, "invalid api key").kind,
            OcrFailureKind::Permanent
        );
        assert_eq!(
            glm_http_error(reqwest::StatusCode::PAYLOAD_TOO_LARGE, "too large").kind,
            OcrFailureKind::Permanent
        );
    }
}
