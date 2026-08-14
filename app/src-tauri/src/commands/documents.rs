use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use lopdf::{dictionary, xobject, Document, Object, ObjectId, Stream};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use tauri::{Emitter, State, WebviewWindow};
use tokio::time::Instant;

use crate::commands::baidu_ocr::{self, BaiduOcrConfig, BaiduOcrMode, BaiduOcrOutput};
use crate::commands::cancel_state::CancelState;
use crate::commands::fs::{atomic_write_bytes, preprocess_file};
use crate::commands::errors::{has_error_code, summarize_http_body, ABORTED};
use crate::commands::pdf_page_edit::{
    add_pdf_page_labels, PdfPageLabelAlignment, PdfPageLabelPosition,
};
use crate::commands::pdf_processing::{
    extract_native_page_batch,
    get_pdf_page_count as get_oxidize_pdf_page_count, load_pdf_checkpoint, normalize_page_text,
    parse_ocr_batch_markdown_with_diagnostics, prepare_pdf_ocr_window,
    render_pdf_page_range_markdown, save_pdf_checkpoint, PdfPageCheckpoint, PdfPageTextSource,
    PdfProcessingCheckpoint, PreparedPdfOcrWindow, PDF_PAGE_BATCH_SIZE,
};

const DOCUMENT_READ_PROGRESS_EVENT: &str = "document-read-progress";
pub(crate) const DEFAULT_GLM_OCR_API_URL: &str = "https://open.bigmodel.cn/api/paas/v4/layout_parsing";
pub(crate) const DEFAULT_GLM_OCR_MODEL: &str = "glm-ocr";
const OCR_CONNECT_TIMEOUT_SECONDS: u64 = 20;
pub(crate) const OCR_REQUEST_TIMEOUT_SECONDS: u64 = 180;
const OCR_SINGLE_PAGE_RETRY_TIMEOUT_SECONDS: u64 = 180;
pub(crate) const OCR_WINDOW_RETRY_BUDGET_SECONDS: u64 = 300;
const MAX_OCR_INPUT_BYTES: u64 = 20 * 1024 * 1024;
const PDF_PAGE_FOOTER_HEIGHT: f64 = 32.0;
const PDF_PAGE_FOOTER_FONT_SIZE: f64 = 11.0;
const PDF_PAGE_FOOTER_BASELINE_OFFSET: f64 = 10.0;

#[derive(Serialize, Deserialize, Clone)]
pub struct GlmOcrConfig {
    pub api_url: String,
    pub api_key: String,
    pub model: String,
}

impl std::fmt::Debug for GlmOcrConfig {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("GlmOcrConfig")
            .field("api_url", &self.api_url)
            .field("api_key", &"***")
            .field("model", &self.model)
            .finish()
    }
}

#[derive(Serialize, Deserialize, Clone)]
pub struct OcrConfig {
    pub glm: Option<GlmOcrConfig>,
    pub baidu: Option<BaiduOcrConfig>,
    #[serde(default)]
    pub accepted_backends: Vec<String>,
}

impl std::fmt::Debug for OcrConfig {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("OcrConfig")
            .field("glm", &self.glm)
            .field("baidu", &self.baidu)
            .field("accepted_backends", &self.accepted_backends)
            .finish()
    }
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
    #[serde(default)]
    pub missing_pages: Vec<u32>,
    #[serde(default)]
    pub checkpoint_hit_pages: Vec<u32>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DocumentReadProgressPayload {
    request_id: String,
    stage: String,
    message: String,
}

#[derive(Default)]
pub struct DocumentCancelState(CancelState);

impl std::ops::Deref for DocumentCancelState {
    type Target = CancelState;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

#[derive(Default)]
pub struct PdfCheckpointLocks {
    locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
}

impl PdfCheckpointLocks {
    fn lock_for_path(&self, path: &Path) -> Result<Arc<tokio::sync::Mutex<()>>, String> {
        let canonical = fs::canonicalize(path)
            .map_err(|error| format!("FILE_IO: 无法规范化 PDF 路径：{}", error))?;
        let mut key = canonical.to_string_lossy().replace('\\', "/");
        #[cfg(windows)]
        {
            key.make_ascii_lowercase();
        }
        let mut locks = self
            .locks
            .lock()
            .map_err(|_| "FILE_IO: PDF checkpoint 路径锁已损坏。".to_string())?;
        // 会话内不同 PDF 的数量有自然上限；保留条目可避免清理竞态。
        Ok(locks
            .entry(key)
            .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
            .clone())
    }
}

static GLM_OCR_HTTP_CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();

#[derive(Debug, Deserialize)]
struct GlmOcrResponse {
    md_results: Option<String>,
    markdown_result: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum OcrFailureKind {
    Aborted,
    Transient,
    Authentication,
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
    page_backends: BTreeMap<u32, String>,
    warning: Option<String>,
    detected_markers: Vec<u32>,
    response_chars: usize,
    single_page_retries: HashSet<u32>,
}

impl PdfOcrOutput {
    fn backend_for_page(&self, page_number: u32) -> &str {
        self.page_backends
            .get(&page_number)
            .map(String::as_str)
            .unwrap_or(&self.backend)
    }
}

#[derive(Debug, PartialEq, Eq)]
enum OcrRetryBudgetError {
    Exhausted,
    TimedOut(u64),
}

async fn await_with_ocr_retry_budget<T, F>(
    deadline: Instant,
    future: F,
) -> Result<T, OcrRetryBudgetError>
where
    F: std::future::Future<Output = T>,
{
    let remaining = deadline.saturating_duration_since(Instant::now());
    if remaining.is_zero() {
        return Err(OcrRetryBudgetError::Exhausted);
    }
    let timeout = remaining.min(Duration::from_secs(
        OCR_SINGLE_PAGE_RETRY_TIMEOUT_SECONDS,
    ));
    tokio::time::timeout(timeout, future)
        .await
        .map_err(|_| OcrRetryBudgetError::TimedOut(timeout.as_secs()))
}

#[derive(Debug, Default)]
struct PdfOcrRouteState {
    glm_authentication_failed: bool,
}

impl PdfOcrRouteState {
    fn should_try_glm(&self, config: &OcrConfig) -> bool {
        !self.glm_authentication_failed && config.glm.is_some()
    }

    fn record_glm_failure(&mut self, failure_kind: OcrFailureKind, has_baidu: bool) {
        if has_baidu && failure_kind == OcrFailureKind::Authentication {
            self.glm_authentication_failed = true;
        }
    }
}

fn should_fallback_to_baidu(failure_kind: OcrFailureKind, has_baidu: bool) -> bool {
    has_baidu
        && matches!(
            failure_kind,
            OcrFailureKind::Transient | OcrFailureKind::Authentication
        )
}

fn glm_fallback_progress_message(failure_kind: OcrFailureKind) -> &'static str {
    if failure_kind == OcrFailureKind::Authentication {
        "GLM-OCR 鉴权失败，正在切换百度 OCR..."
    } else {
        "GLM-OCR 暂时不可用，正在切换百度 OCR..."
    }
}

fn glm_fallback_warning(failure_kind: OcrFailureKind, remaining_document: bool) -> String {
    if failure_kind == OcrFailureKind::Authentication {
        if remaining_document {
            "GLM-OCR 鉴权失败，本 PDF 剩余页面已自动改用百度 OCR；新任务仍会重新尝试 GLM-OCR。"
                .to_string()
        } else {
            "GLM-OCR 鉴权失败，本次已自动改用百度 OCR。".to_string()
        }
    } else if remaining_document {
        "GLM-OCR 暂时不可用，本批次已自动改用百度 OCR。".to_string()
    } else {
        "GLM-OCR 暂时不可用，本次已自动改用百度 OCR。".to_string()
    }
}

fn anonymous_source_id(path: &str) -> String {
    let digest = Sha256::digest(path.replace('\\', "/").to_ascii_lowercase().as_bytes());
    format!("{:x}", digest)[..12].to_string()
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
    checkpoint_locks: State<'_, PdfCheckpointLocks>,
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
        &checkpoint_locks,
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
    checkpoint_locks: &PdfCheckpointLocks,
    path: String,
    case_path: Option<String>,
    request_id: &str,
    ocr_config: Option<OcrConfig>,
    prefer_ocr: Option<bool>,
) -> Result<DocumentReadResult, String> {
    let file_path = Path::new(&path);
    if !file_path.exists() {
        return Err(format!("FILE_NOT_FOUND: 文件不存在：{}", path));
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
                checkpoint_locks,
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
        missing_pages: Vec::new(),
        checkpoint_hit_pages: Vec::new(),
    })
}

fn checkpoint_page_satisfies(
    pages: &BTreeMap<u32, PdfPageCheckpoint>,
    page_number: u32,
    prefer_ocr: bool,
) -> bool {
    pages.get(&page_number).is_some_and(|page| {
        !prefer_ocr || page.source == PdfPageTextSource::Ocr
    })
}

fn build_pdf_read_result(
    first_page: u32,
    last_page: u32,
    pages: &BTreeMap<u32, PdfPageCheckpoint>,
    remaining_pages: &[u32],
    checkpoint_hit_pages: Vec<u32>,
    warnings: Vec<String>,
) -> DocumentReadResult {
    let page_text = pages
        .iter()
        .map(|(page_number, page)| (*page_number, page.text.clone()))
        .collect::<BTreeMap<_, _>>();
    let markdown = render_pdf_page_range_markdown(first_page, last_page, &page_text, true);
    let used_ocr = pages.iter().any(|(page_number, page)| {
        *page_number >= first_page
            && *page_number <= last_page
            && page.source == PdfPageTextSource::Ocr
    });
    let mut ocr_backends = pages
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

    DocumentReadResult {
        markdown,
        used_ocr,
        complete: remaining_pages.is_empty(),
        warnings,
        ocr_backends,
        missing_pages: remaining_pages.to_vec(),
        checkpoint_hit_pages,
    }
}

async fn persist_pdf_checkpoint(
    checkpoint_path: &Option<PathBuf>,
    checkpoint: &PdfProcessingCheckpoint,
    context: &str,
) -> Result<(), String> {
    let checkpoint_path = checkpoint_path.clone();
    let checkpoint_snapshot = checkpoint.clone();
    tauri::async_runtime::spawn_blocking(move || {
        save_pdf_checkpoint(checkpoint_path.as_deref(), &checkpoint_snapshot)
    })
    .await
    .map_err(|error| format!("FILE_IO: {}检查点写入线程失败：{}", context, error))??;
    Ok(())
}

async fn read_pdf_as_markdown(
    window: &WebviewWindow,
    cancel_state: &DocumentCancelState,
    checkpoint_locks: &PdfCheckpointLocks,
    request_id: &str,
    path: String,
    case_path: Option<String>,
    ocr_config: Option<OcrConfig>,
    prefer_ocr: bool,
    page_range: Option<(u32, u32)>,
) -> Result<DocumentReadResult, String> {
    check_document_cancelled(cancel_state, request_id)?;
    let checkpoint_lock = checkpoint_locks.lock_for_path(Path::new(&path))?;
    let _checkpoint_guard = tokio::select! {
        guard = checkpoint_lock.lock() => guard,
        _ = wait_until_document_cancelled(cancel_state, request_id) => {
            return Err("ABORTED: aborted".to_string());
        }
    };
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
    let mut ocr_route_state = PdfOcrRouteState::default();
    let checkpoint_hit_pages = (first_page..=last_page)
        .filter(|page_number| {
            checkpoint_page_satisfies(&checkpoint.pages, *page_number, prefer_ocr)
        })
        .collect::<Vec<_>>();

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
            persist_pdf_checkpoint(&checkpoint_path, &checkpoint, "大 PDF ").await?;
        }
    }

    let mut ocr_pending = (first_page..=last_page)
        .filter(|page_number| {
            !checkpoint_page_satisfies(&checkpoint.pages, *page_number, prefer_ocr)
        })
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
                let (prepared_window, build_result) = tauri::async_runtime::spawn_blocking(move || {
                    let prepared = prepare_pdf_ocr_window(Path::new(&source_path), &page_window)?;
                    let build_result = prepared.build_batches()?;
                    Ok::<_, String>((prepared, build_result))
                })
                .await
                .map_err(|error| format!("FILE_IO: OCR 批次生成线程失败：{}", error))??;
                let prepared_window = Arc::new(prepared_window);
                let retry_deadline =
                    Instant::now() + Duration::from_secs(OCR_WINDOW_RETRY_BUDGET_SECONDS);
                for (page_number, reason) in build_result.skipped_pages {
                    warnings.push(format!("PDF 第 {} 页：{}", page_number, reason));
                }

                for batch in build_result.batches {
                    check_document_cancelled(cancel_state, request_id)?;
                    let batch_input_bytes = batch.bytes.len();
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
                        &prepared_window,
                        batch.bytes,
                        &batch.pages,
                        &config,
                        &mut ocr_route_state,
                        &format!("正在识别 PDF {}...", page_label),
                        retry_deadline,
                    )
                    .await
                    {
                        Ok(output) => output,
                        Err(error) if has_error_code(&error, ABORTED) => return Err(error),
                        Err(error) if best_effort => {
                            warnings.push(format!(
                                "PDF {} OCR 未完成，本次返回已写入 checkpoint 的页面：{}",
                                page_label, error
                            ));
                            continue;
                        }
                        Err(error) => return Err(error),
                    };
                    if let Some(warning) = &output.warning {
                        warnings.push(warning.clone());
                    }
                    for (page_number, text) in &output.pages {
                        let backend = output.backend_for_page(*page_number).to_string();
                        checkpoint.pages.insert(
                            *page_number,
                            PdfPageCheckpoint {
                                text: text.clone(),
                                source: PdfPageTextSource::Ocr,
                                ocr_backend: Some(backend),
                            },
                        );
                    }

                    // Persist paid/successful pages before any missing-page
                    // recovery. Cancellation or a retry timeout must not roll
                    // the whole batch back to the previous window.
                    persist_pdf_checkpoint(&checkpoint_path, &checkpoint, "OCR ").await?;

                    let missing = batch
                        .pages
                        .iter()
                        .copied()
                        .filter(|page_number| {
                            !checkpoint_page_satisfies(
                                &checkpoint.pages,
                                *page_number,
                                prefer_ocr,
                            )
                        })
                        .collect::<Vec<_>>();
                    if !missing.is_empty() {
                        warnings.push(format!(
                            "OCR 诊断：request={}，source={}，strategy=window-preserved-top-bottom-marker，期望页={}，检测标记={}，解析页={}，missing={}，响应={}字符，backend={}，输入={:.1}MiB，拆分层级={}，checkpoint已完成={}页。",
                            request_id,
                            anonymous_source_id(&path),
                            batch.pages
                                .iter()
                                .map(u32::to_string)
                                .collect::<Vec<_>>()
                                .join("、"),
                            output
                                .detected_markers
                                .iter()
                                .map(u32::to_string)
                                .collect::<Vec<_>>()
                                .join("、"),
                            output
                                .pages
                                .keys()
                                .map(u32::to_string)
                                .collect::<Vec<_>>()
                                .join("、"),
                            missing
                                .iter()
                                .map(u32::to_string)
                                .collect::<Vec<_>>()
                                .join("、"),
                            output.response_chars,
                            output.backend,
                            batch_input_bytes as f64 / 1_048_576.0,
                            batch.split_depth,
                            checkpoint.pages.len(),
                        ));
                    }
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
                            if output.single_page_retries.contains(&page_number) {
                                warnings.push(format!(
                                    "PDF 第 {} 页已完成一次受控单页补救，仍未返回可用正文。",
                                    page_number
                                ));
                                continue;
                            }
                            check_document_cancelled(cancel_state, request_id)?;
                            let remaining_budget =
                                retry_deadline.saturating_duration_since(Instant::now());
                            if remaining_budget.is_zero() {
                                warnings.push(format!(
                                    "PDF 第 {} 页未补齐：本窗口单页补救已达到 {} 秒总预算。",
                                    page_number, OCR_WINDOW_RETRY_BUDGET_SECONDS
                                ));
                                break;
                            }
                            let retry_timeout = remaining_budget.min(Duration::from_secs(
                                OCR_SINGLE_PAGE_RETRY_TIMEOUT_SECONDS,
                            ));
                            let provider = if ocr_route_state.should_try_glm(&config) {
                                "GLM-OCR".to_string()
                            } else {
                                config
                                    .baidu
                                    .as_ref()
                                    .map(|baidu| baidu.mode.backend_id().to_string())
                                    .unwrap_or_else(|| "OCR".to_string())
                            };
                            emit_progress(
                                window,
                                request_id,
                                "pdf-ocr-retry",
                                &format!(
                                    "第 {} 页正在进行唯一一次单页补救（{}，本页最多 {} 秒，窗口剩余 {} 秒）...",
                                    page_number,
                                    provider,
                                    retry_timeout.as_secs(),
                                    remaining_budget.as_secs(),
                                ),
                            );
                            let retry_window = Arc::clone(&prepared_window);
                            let retry_bytes = tauri::async_runtime::spawn_blocking(move || {
                                retry_window.build_pdf_bytes(&[page_number])
                            })
                            .await
                            .map_err(|error| {
                                format!("FILE_IO: 单页 OCR 输入生成线程失败：{}", error)
                            })??;
                            let retry_pages = [page_number];
                            let retry_message =
                                format!("正在重新识别 PDF 第 {} 页...", page_number);
                            let retry_future = perform_pdf_ocr_batch(
                                window,
                                cancel_state,
                                request_id,
                                &prepared_window,
                                retry_bytes,
                                &retry_pages,
                                &config,
                                &mut ocr_route_state,
                                &retry_message,
                                retry_deadline,
                            );
                            let retry_output = match await_with_ocr_retry_budget(
                                retry_deadline,
                                retry_future,
                            )
                            .await
                            {
                                Ok(Ok(output)) => output,
                                Ok(Err(error)) if has_error_code(&error, ABORTED) => return Err(error),
                                Ok(Err(error)) => {
                                    warnings.push(format!(
                                        "PDF 第 {} 页单页补救失败：{}",
                                        page_number, error
                                    ));
                                    continue;
                                }
                                Err(OcrRetryBudgetError::Exhausted) => {
                                    warnings.push(format!(
                                        "PDF 第 {} 页未补齐：本窗口单页补救总预算已用尽。",
                                        page_number
                                    ));
                                    break;
                                }
                                Err(OcrRetryBudgetError::TimedOut(timeout_seconds)) => {
                                    warnings.push(format!(
                                        "PDF 第 {} 页单页补救等待超过 {} 秒，已停止该页补救。",
                                        page_number,
                                        timeout_seconds
                                    ));
                                    continue;
                                }
                            };
                            if let Some(warning) = &retry_output.warning {
                                warnings.push(warning.clone());
                            }
                            let text = retry_output
                                .pages
                                .get(&page_number)
                                .cloned()
                                .unwrap_or_default();
                            if !text.is_empty() {
                                let backend = retry_output
                                    .backend_for_page(page_number)
                                    .to_string();
                                checkpoint.pages.insert(
                                    page_number,
                                    PdfPageCheckpoint {
                                        text,
                                        source: PdfPageTextSource::Ocr,
                                        ocr_backend: Some(backend),
                                    },
                                );
                                persist_pdf_checkpoint(&checkpoint_path, &checkpoint, "OCR 单页补救 ")
                                    .await?;
                            } else {
                                warnings.push(format!(
                                    "PDF 第 {} 页单页补救已完成，但未返回可用正文。",
                                    page_number
                                ));
                            }
                        }
                    }
                }
            }
        } else {
            warnings.push(format!(
                "共有 {} 页未检测到可靠文字层，当前未启用 OCR。",
                ocr_pending.len()
            ));
        }
    }

    ocr_pending.retain(|page_number| {
        !checkpoint_page_satisfies(&checkpoint.pages, *page_number, prefer_ocr)
    });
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
    Ok(build_pdf_read_result(
        first_page,
        last_page,
        &checkpoint.pages,
        &ocr_pending,
        checkpoint_hit_pages,
        warnings,
    ))
}

#[tauri::command]
pub async fn read_pdf_pages_as_markdown(
    window: WebviewWindow,
    cancel_state: State<'_, DocumentCancelState>,
    checkpoint_locks: State<'_, PdfCheckpointLocks>,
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
        &checkpoint_locks,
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
        if let Some(glm) = &config.glm {
            config.accepted_backends.push(format!("glm:{}", glm.model));
        }
        if let Some(baidu) = &config.baidu {
            config
                .accepted_backends
                .push(baidu.mode.backend_id().to_string());
            if let Some(compatibility_backend) = baidu.mode.compatibility_backend_id() {
                config
                    .accepted_backends
                    .push(compatibility_backend.to_string());
            }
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
    let on_baidu_poll = |poll_count: u32| {
        emit_progress(
            window,
            request_id,
            "ocr-wait",
            &format!("仍在等待百度解析（第 {} 次轮询）...", poll_count),
        );
    };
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
                    missing_pages: Vec::new(),
                    checkpoint_hit_pages: Vec::new(),
                });
            }
            Err(error) if error.kind == OcrFailureKind::Aborted => return Err(error.message),
            Err(error) if should_fallback_to_baidu(error.kind, config.baidu.is_some()) => {
                emit_progress(
                    window,
                    request_id,
                    "ocr-fallback",
                    glm_fallback_progress_message(error.kind),
                );
                let output = baidu_ocr::recognize(
                    config.baidu.as_ref().expect("checked above"),
                    &payload.bytes,
                    &payload.file_name,
                    &payload.mime_type,
                    None,
                    &cancelled,
                    &on_baidu_poll,
                )
                .await
                .map_err(|baidu_error| {
                    if has_error_code(&baidu_error.message, ABORTED) {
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
                    warnings: vec![glm_fallback_warning(error.kind, false)],
                    ocr_backends: vec![output.backend],
                    missing_pages: Vec::new(),
                    checkpoint_hit_pages: Vec::new(),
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
        &on_baidu_poll,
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
        missing_pages: Vec::new(),
        checkpoint_hit_pages: Vec::new(),
    })
}

async fn perform_baidu_pdf_batch(
    window: &WebviewWindow,
    cancel_state: &DocumentCancelState,
    request_id: &str,
    prepared_window: &Arc<PreparedPdfOcrWindow>,
    batch_bytes: &[u8],
    pages: &[u32],
    config: &BaiduOcrConfig,
    retry_deadline: Instant,
) -> Result<(BaiduOcrOutput, Option<String>, HashSet<u32>), String> {
    let cancelled = || cancel_state.is_cancelled(request_id);
    let on_baidu_poll = |poll_count: u32| {
        emit_progress(
            window,
            request_id,
            "ocr-wait",
            &format!("仍在等待百度解析（第 {} 次轮询）...", poll_count),
        );
    };
    let mut batch_error = None;
    if config.mode == BaiduOcrMode::DocumentParse {
        match baidu_ocr::recognize(
            config,
            batch_bytes,
            "ocr-batch.pdf",
            "application/pdf",
            Some(pages),
            &cancelled,
            &on_baidu_poll,
        )
        .await
        {
            Ok(output) => return Ok((output, None, HashSet::new())),
            Err(error) if error.should_retry_page_by_page() && pages.len() > 1 => {
                batch_error = Some(error.message);
            }
            Err(error) => return Err(error.message),
        }
    }

    let mut combined = BTreeMap::new();
    let mut backend = config.mode.backend_id().to_string();
    let mut page_backends = BTreeMap::new();
    let mut retry_warnings = Vec::new();
    let mut single_page_retries = HashSet::new();
    for page_number in pages {
        check_document_cancelled(cancel_state, request_id)?;
        let page = *page_number;
        let retry_window = Arc::clone(prepared_window);
        let single_bytes = tauri::async_runtime::spawn_blocking(move || {
            retry_window.build_pdf_bytes(&[page])
        })
        .await
        .map_err(|error| format!("FILE_IO: 百度单页 OCR 输入生成线程失败：{}", error))??;
        let single_file_name = format!("page-{}.pdf", page_number);
        let single_pages = [*page_number];
        let recognize = baidu_ocr::recognize(
            config,
            &single_bytes,
            &single_file_name,
            "application/pdf",
            Some(&single_pages),
            &cancelled,
            &on_baidu_poll,
        );
        let output = if batch_error.is_some() {
            single_page_retries.insert(page);
            let remaining_budget = retry_deadline.saturating_duration_since(Instant::now());
            if remaining_budget.is_zero() {
                retry_warnings.push(format!(
                    "百度 OCR 第 {} 页未补齐：窗口单页补救总预算已用尽。",
                    page
                ));
                break;
            }
            let page_timeout =
                remaining_budget.min(Duration::from_secs(OCR_SINGLE_PAGE_RETRY_TIMEOUT_SECONDS));
            emit_progress(
                window,
                request_id,
                "pdf-ocr-retry",
                &format!(
                    "百度 OCR 第 {} 页正在进行唯一一次单页补救（{}，本页最多 {} 秒，窗口剩余 {} 秒）...",
                    page,
                    config.mode.backend_id(),
                    page_timeout.as_secs(),
                    remaining_budget.as_secs(),
                ),
            );
            match await_with_ocr_retry_budget(retry_deadline, recognize).await {
                Ok(Ok(output)) => output,
                Ok(Err(error)) if has_error_code(&error.message, ABORTED) => {
                    return Err(error.message)
                }
                Ok(Err(error)) => {
                    retry_warnings.push(format!(
                        "百度 OCR 第 {} 页单页补救失败：{}",
                        page, error.message
                    ));
                    continue;
                }
                Err(OcrRetryBudgetError::Exhausted) => {
                    retry_warnings.push(format!(
                        "百度 OCR 第 {} 页未补齐：窗口单页补救总预算已用尽。",
                        page
                    ));
                    break;
                }
                Err(OcrRetryBudgetError::TimedOut(timeout_seconds)) => {
                    retry_warnings.push(format!(
                        "百度 OCR 第 {} 页单页补救等待超过 {} 秒，已停止该页补救。",
                        page,
                        timeout_seconds
                    ));
                    continue;
                }
            }
        } else {
            recognize.await.map_err(|error| error.message)?
        };
        backend = output.backend.clone();
        page_backends.extend(output.page_backends);
        combined.extend(output.pages);
    }
    let warning = batch_error.map(|batch_error| {
        let retry_detail = if retry_warnings.is_empty() {
            "已切换为受控单页补救。".to_string()
        } else {
            retry_warnings.join("；")
        };
        format!("{}；{}", batch_error, retry_detail)
    });
    Ok((
        BaiduOcrOutput {
            pages: combined,
            backend,
            page_backends,
        },
        warning,
        single_page_retries,
    ))
}

async fn perform_pdf_ocr_batch(
    window: &WebviewWindow,
    cancel_state: &DocumentCancelState,
    request_id: &str,
    prepared_window: &Arc<PreparedPdfOcrWindow>,
    bytes: Vec<u8>,
    pages: &[u32],
    config: &OcrConfig,
    route_state: &mut PdfOcrRouteState,
    start_message: &str,
    retry_deadline: Instant,
) -> Result<PdfOcrOutput, String> {
    check_document_cancelled(cancel_state, request_id)?;
    emit_progress(window, request_id, "ocr-start", start_message);
    let baidu_fallback = config.baidu.as_ref();
    if route_state.should_try_glm(config) {
        let glm = config.glm.as_ref().expect("route checked above");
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
                let response_chars = markdown.chars().count();
                let parsed_result = parse_ocr_batch_markdown_with_diagnostics(&markdown, pages);
                let mut parsed = parsed_result.pages;
                if parsed.is_empty() && pages.len() == 1 {
                    let text = normalize_page_text(&markdown);
                    if !text.is_empty() {
                        parsed.insert(pages[0], text);
                    }
                }
                return Ok(PdfOcrOutput {
                    page_backends: parsed
                        .keys()
                        .copied()
                        .map(|page_number| (page_number, format!("glm:{}", glm.model)))
                        .collect(),
                    pages: parsed,
                    backend: format!("glm:{}", glm.model),
                    warning: None,
                    detected_markers: parsed_result.detected_markers,
                    response_chars,
                    single_page_retries: HashSet::new(),
                });
            }
            Err(error) if error.kind == OcrFailureKind::Aborted => return Err(error.message),
            Err(error) if should_fallback_to_baidu(error.kind, baidu_fallback.is_some()) => {
                route_state.record_glm_failure(error.kind, baidu_fallback.is_some());
                emit_progress(
                    window,
                    request_id,
                    "ocr-fallback",
                    glm_fallback_progress_message(error.kind),
                );
                let (output, baidu_warning, single_page_retries) = perform_baidu_pdf_batch(
                    window,
                    cancel_state,
                    request_id,
                    prepared_window,
                    &bytes,
                    pages,
                    baidu_fallback.expect("checked above"),
                    retry_deadline,
                )
                .await
                .map_err(|baidu_error| {
                    if has_error_code(&baidu_error, ABORTED) {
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
                    detected_markers: output.pages.keys().copied().collect(),
                    response_chars: output.markdown().chars().count(),
                    pages: output.pages,
                    backend: output.backend,
                    page_backends: output.page_backends,
                    warning: Some(match baidu_warning {
                        Some(warning) => format!(
                            "{}；{}",
                            glm_fallback_warning(error.kind, true),
                            warning
                        ),
                        None => glm_fallback_warning(error.kind, true),
                    }),
                    single_page_retries,
                });
            }
            Err(error) => return Err(error.message),
        }
    }

    let baidu = baidu_fallback.ok_or_else(|| {
        "MISSING_CONFIG: 当前未配置可用 OCR 服务 || hint: 请配置 GLM API Key 或百度 OCR AK/SK。"
            .to_string()
    })?;
    let (output, warning, single_page_retries) = perform_baidu_pdf_batch(
        window,
        cancel_state,
        request_id,
        prepared_window,
        &bytes,
        pages,
        baidu,
        retry_deadline,
    )
    .await?;
    Ok(PdfOcrOutput {
        detected_markers: output.pages.keys().copied().collect(),
        response_chars: output.markdown().chars().count(),
        pages: output.pages,
        backend: output.backend,
        page_backends: output.page_backends,
        warning,
        single_page_retries,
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

    let client = glm_ocr_http_client()?;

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

fn glm_ocr_http_client() -> Result<&'static reqwest::Client, OcrFailure> {
    GLM_OCR_HTTP_CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(OCR_CONNECT_TIMEOUT_SECONDS))
                .timeout(Duration::from_secs(OCR_REQUEST_TIMEOUT_SECONDS))
                .build()
                .map_err(|error| error.to_string())
        })
        .as_ref()
        .map_err(|error| {
            OcrFailure::new(
                OcrFailureKind::Transient,
                format!("UPSTREAM_FAILURE: 创建 GLM-OCR HTTP 客户端失败：{}", error),
            )
        })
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
    let authentication_failed = matches!(
        status,
        reqwest::StatusCode::UNAUTHORIZED | reqwest::StatusCode::FORBIDDEN
    ) || normalized.contains("invalid api key")
        || normalized.contains("invalid token")
        || normalized.contains("token expired")
        || normalized.contains("token has expired")
        || normalized.contains("令牌已过期")
        || normalized.contains("验证不正确")
        || normalized.contains("鉴权失败");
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
        if authentication_failed {
            OcrFailureKind::Authentication
        } else if transient {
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
    let page_ids = document.get_pages().into_values().collect::<Vec<_>>();
    let total_pages = page_ids.len();
    let labels = page_ids
        .into_iter()
        .enumerate()
        .map(|(index, page_id)| (page_id, format!("{} / {}", index + 1, total_pages)))
        .collect::<Vec<_>>();
    add_pdf_page_labels(
        document,
        &labels,
        PDF_PAGE_FOOTER_HEIGHT,
        PDF_PAGE_FOOTER_FONT_SIZE,
        PDF_PAGE_FOOTER_BASELINE_OFFSET,
        PdfPageLabelPosition::Bottom,
        PdfPageLabelAlignment::Center,
        b"PgNumF1",
    )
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
        let media_box = crate::commands::pdf_page_edit::get_page_media_box(&document, page_id)
            .expect("page size should be readable");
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
    fn glm_auth_errors_are_distinct_from_permanent_input_errors() {
        assert_eq!(
            glm_http_error(reqwest::StatusCode::UNAUTHORIZED, "invalid api key").kind,
            OcrFailureKind::Authentication
        );
        assert_eq!(
            glm_http_error(reqwest::StatusCode::FORBIDDEN, "令牌已过期或验证不正确").kind,
            OcrFailureKind::Authentication
        );
        assert_eq!(
            glm_http_error(reqwest::StatusCode::PAYLOAD_TOO_LARGE, "too large").kind,
            OcrFailureKind::Permanent
        );
    }

    #[test]
    fn glm_auth_failure_falls_back_only_when_baidu_is_available() {
        assert!(should_fallback_to_baidu(
            OcrFailureKind::Authentication,
            true
        ));
        assert!(!should_fallback_to_baidu(
            OcrFailureKind::Authentication,
            false
        ));
        assert!(!should_fallback_to_baidu(OcrFailureKind::Permanent, true));
    }

    #[test]
    fn ocr_config_debug_output_redacts_all_credentials() {
        let config = OcrConfig {
            glm: Some(GlmOcrConfig {
                api_url: DEFAULT_GLM_OCR_API_URL.to_string(),
                api_key: "glm-secret".to_string(),
                model: DEFAULT_GLM_OCR_MODEL.to_string(),
            }),
            baidu: Some(BaiduOcrConfig {
                api_key: "baidu-ak".to_string(),
                secret_key: "baidu-sk".to_string(),
                mode: BaiduOcrMode::AccurateBasic,
            }),
            accepted_backends: Vec::new(),
        };

        let debug = format!("{:?}", config);
        assert!(!debug.contains("glm-secret"));
        assert!(!debug.contains("baidu-ak"));
        assert!(!debug.contains("baidu-sk"));
        assert!(debug.contains("***"));
    }

    #[test]
    fn glm_ocr_http_client_is_reused_between_requests() {
        let first = glm_ocr_http_client().expect("GLM client should build") as *const _;
        let second = glm_ocr_http_client().expect("GLM client should be reused") as *const _;
        assert_eq!(first, second);
    }

    #[test]
    fn pdf_route_skips_glm_after_auth_failure_for_current_document() {
        let config = OcrConfig {
            glm: Some(GlmOcrConfig {
                api_url: DEFAULT_GLM_OCR_API_URL.to_string(),
                api_key: "invalid".to_string(),
                model: DEFAULT_GLM_OCR_MODEL.to_string(),
            }),
            baidu: Some(BaiduOcrConfig {
                api_key: "baidu-ak".to_string(),
                secret_key: "baidu-sk".to_string(),
                mode: BaiduOcrMode::DocumentParse,
            }),
            accepted_backends: Vec::new(),
        };
        let mut route = PdfOcrRouteState::default();

        assert!(route.should_try_glm(&config));
        route.record_glm_failure(OcrFailureKind::Authentication, true);
        assert!(!route.should_try_glm(&config));

        let new_task_route = PdfOcrRouteState::default();
        assert!(new_task_route.should_try_glm(&config));
    }

    #[tokio::test]
    async fn checkpoint_path_lock_prevents_concurrent_lost_updates() {
        let directory = tempdir().expect("temporary directory");
        let source_path = directory.path().join("source.pdf");
        fs::write(&source_path, b"checkpoint source").expect("source should be written");
        let locks = Arc::new(PdfCheckpointLocks::default());

        let mut tasks = Vec::new();
        for page_number in [1_u32, 2_u32] {
            let locks = Arc::clone(&locks);
            let case_path = directory.path().to_path_buf();
            let source_path = source_path.clone();
            tasks.push(tokio::spawn(async move {
                let path_lock = locks
                    .lock_for_path(&source_path)
                    .expect("path lock should resolve");
                let _guard = path_lock.lock().await;
                let (checkpoint_path, mut checkpoint) = load_pdf_checkpoint(
                    Some(&case_path),
                    &source_path,
                    2,
                    &[],
                )
                .expect("checkpoint should load");
                tokio::task::yield_now().await;
                checkpoint.pages.insert(
                    page_number,
                    PdfPageCheckpoint {
                        text: format!("第 {} 页", page_number),
                        source: PdfPageTextSource::Ocr,
                        ocr_backend: Some("test:ocr".to_string()),
                    },
                );
                save_pdf_checkpoint(checkpoint_path.as_deref(), &checkpoint)
                    .expect("checkpoint should save");
            }));
        }

        for task in tasks {
            task.await.expect("checkpoint task should finish");
        }

        let (_, checkpoint) = load_pdf_checkpoint(
            Some(directory.path()),
            &source_path,
            2,
            &[],
        )
        .expect("final checkpoint should load");
        assert_eq!(checkpoint.pages.len(), 2);
        assert!(checkpoint.pages.contains_key(&1));
        assert!(checkpoint.pages.contains_key(&2));
    }

    #[test]
    fn prefer_ocr_keeps_native_pages_until_each_page_is_replaced() {
        let mut pages = BTreeMap::from([
            (1, PdfPageCheckpoint {
                text: "原生第一页".to_string(),
                source: PdfPageTextSource::Native,
                ocr_backend: None,
            }),
            (2, PdfPageCheckpoint {
                text: "原生第二页".to_string(),
                source: PdfPageTextSource::Native,
                ocr_backend: None,
            }),
        ]);

        assert!(!checkpoint_page_satisfies(&pages, 1, true));
        pages.insert(1, PdfPageCheckpoint {
            text: "OCR 第一页".to_string(),
            source: PdfPageTextSource::Ocr,
            ocr_backend: Some("glm:glm-ocr".to_string()),
        });

        assert!(checkpoint_page_satisfies(&pages, 1, true));
        assert_eq!(pages.get(&2).map(|page| page.text.as_str()), Some("原生第二页"));
        assert_eq!(pages.get(&2).map(|page| &page.source), Some(&PdfPageTextSource::Native));
    }

    #[test]
    fn prefer_ocr_partial_checkpoint_save_preserves_failed_native_range_on_disk() {
        let directory = tempdir().expect("temporary directory");
        let source_path = directory.path().join("source.pdf");
        fs::write(&source_path, b"checkpoint source").expect("source should be written");
        let (checkpoint_path, mut checkpoint) = load_pdf_checkpoint(
            Some(directory.path()),
            &source_path,
            2,
            &[],
        )
        .expect("checkpoint should load");
        for page_number in [1_u32, 2_u32] {
            checkpoint.pages.insert(page_number, PdfPageCheckpoint {
                text: format!("原生第 {} 页", page_number),
                source: PdfPageTextSource::Native,
                ocr_backend: None,
            });
        }
        save_pdf_checkpoint(checkpoint_path.as_deref(), &checkpoint)
            .expect("native checkpoint should save");

        checkpoint.pages.insert(1, PdfPageCheckpoint {
            text: "OCR 第一页".to_string(),
            source: PdfPageTextSource::Ocr,
            ocr_backend: Some("glm:glm-ocr".to_string()),
        });
        save_pdf_checkpoint(checkpoint_path.as_deref(), &checkpoint)
            .expect("partial OCR checkpoint should save");

        let (_, reloaded) = load_pdf_checkpoint(
            Some(directory.path()),
            &source_path,
            2,
            &["glm:glm-ocr".to_string()],
        )
        .expect("partial checkpoint should reload");
        assert_eq!(reloaded.pages.get(&1).map(|page| &page.source), Some(&PdfPageTextSource::Ocr));
        assert_eq!(reloaded.pages.get(&2).map(|page| page.text.as_str()), Some("原生第 2 页"));
        assert_eq!(reloaded.pages.get(&2).map(|page| &page.source), Some(&PdfPageTextSource::Native));
    }

    #[test]
    fn mixed_pdf_routes_keep_each_pages_actual_backend() {
        let output = PdfOcrOutput {
            pages: BTreeMap::from([(1, "第一页".to_string()), (2, "第二页".to_string())]),
            backend: "baidu:accurate_basic+document_parse".to_string(),
            page_backends: BTreeMap::from([
                (1, "baidu:accurate_basic".to_string()),
                (2, "baidu:accurate_basic+document_parse".to_string()),
            ]),
            warning: None,
            detected_markers: vec![1, 2],
            response_chars: 8,
            single_page_retries: HashSet::new(),
        };

        assert_eq!(output.backend_for_page(1), "baidu:accurate_basic");
        assert_eq!(output.backend_for_page(2), "baidu:accurate_basic+document_parse");
    }

    #[test]
    fn skipped_oversized_page_returns_partial_text_warning_and_incomplete_result() {
        let pages = BTreeMap::from([
            (1, PdfPageCheckpoint {
                text: "第一页正文".to_string(),
                source: PdfPageTextSource::Ocr,
                ocr_backend: Some("baidu:accurate_basic".to_string()),
            }),
            (3, PdfPageCheckpoint {
                text: "第三页正文".to_string(),
                source: PdfPageTextSource::Ocr,
                ocr_backend: Some("baidu:accurate_basic".to_string()),
            }),
        ]);
        let warning = "PDF 第 2 页：生成的 OCR 输入超过大小上限，已跳过".to_string();

        let result = build_pdf_read_result(
            1,
            3,
            &pages,
            &[2],
            vec![1],
            vec![warning.clone()],
        );

        assert!(result.markdown.contains("第一页正文"));
        assert!(result.markdown.contains("第三页正文"));
        assert!(!result.complete);
        assert_eq!(result.warnings, vec![warning]);
        assert_eq!(result.missing_pages, vec![2]);
        assert_eq!(result.checkpoint_hit_pages, vec![1]);
    }

    #[tokio::test(start_paused = true)]
    async fn single_page_retry_budget_times_out_without_waiting_indefinitely() {
        let deadline = Instant::now() + Duration::from_secs(5);
        let result = await_with_ocr_retry_budget(deadline, async {
            tokio::time::sleep(Duration::from_secs(60)).await;
            42
        })
        .await;
        assert_eq!(result, Err(OcrRetryBudgetError::TimedOut(5)));
    }

    #[tokio::test]
    async fn successful_batch_pages_are_persisted_before_missing_page_recovery() {
        let directory = tempdir().expect("temporary directory");
        let source_path = directory.path().join("source.pdf");
        fs::write(&source_path, b"checkpoint source").expect("source should be written");
        let (checkpoint_path, mut checkpoint) = load_pdf_checkpoint(
            Some(directory.path()),
            &source_path,
            3,
            &[],
        )
        .expect("checkpoint should load");
        for page_number in [1_u32, 3_u32] {
            checkpoint.pages.insert(
                page_number,
                PdfPageCheckpoint {
                    text: format!("第 {} 页 OCR", page_number),
                    source: PdfPageTextSource::Ocr,
                    ocr_backend: Some("glm:glm-ocr".to_string()),
                },
            );
        }
        persist_pdf_checkpoint(&checkpoint_path, &checkpoint, "测试 ")
            .await
            .expect("successful pages should persist");

        // Simulate cancellation/crash before page 2 recovery starts.
        let (_, reloaded) = load_pdf_checkpoint(
            Some(directory.path()),
            &source_path,
            3,
            &["glm:glm-ocr".to_string()],
        )
        .expect("checkpoint should reload");
        assert!(reloaded.pages.contains_key(&1));
        assert!(!reloaded.pages.contains_key(&2));
        assert!(reloaded.pages.contains_key(&3));
    }
}
