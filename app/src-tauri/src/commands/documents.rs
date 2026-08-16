use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use futures::{stream, StreamExt};
use lopdf::{dictionary, xobject, Document, Object, ObjectId, Stream};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use tauri::{Emitter, State, WebviewWindow};
use tokio::sync::{Semaphore, SemaphorePermit};
use tokio::time::Instant;
use uuid::Uuid;

use crate::commands::baidu_ocr::{self, BaiduOcrConfig, BaiduOcrMode, BaiduOcrOutput};
use crate::commands::cancel_state::CancelState;
use crate::commands::errors::{has_error_code, summarize_http_body, ABORTED};
use crate::commands::fs::{
    atomic_write_bytes, preprocess_file_unchecked, resolve_authorized_path, AuthorizedCaseRoots,
    AuthorizedPathAccess,
};
use crate::commands::pdf_page_edit::{
    add_pdf_page_labels, PdfPageLabelAlignment, PdfPageLabelPosition,
};
use crate::commands::pdf_processing::{
    extract_native_page_batch, get_pdf_page_count as get_oxidize_pdf_page_count,
    load_pdf_checkpoint, normalize_page_text, parse_ocr_batch_markdown_with_diagnostics,
    prepare_pdf_ocr_window, render_pdf_page_range_markdown, save_pdf_checkpoint, PdfPageCheckpoint,
    PdfPageTextSource, PdfProcessingCheckpoint, PreparedPdfOcrWindow, PDF_PAGE_BATCH_SIZE,
};

const DOCUMENT_READ_PROGRESS_EVENT: &str = "document-read-progress";
pub(crate) const DEFAULT_GLM_OCR_API_URL: &str =
    "https://open.bigmodel.cn/api/paas/v4/layout_parsing";
pub(crate) const DEFAULT_GLM_OCR_MODEL: &str = "glm-ocr";
const OCR_CONNECT_TIMEOUT_SECONDS: u64 = 20;
pub(crate) const OCR_REQUEST_TIMEOUT_SECONDS: u64 = 180;
const OCR_SINGLE_PAGE_RETRY_TIMEOUT_SECONDS: u64 = 180;
pub(crate) const OCR_WINDOW_RETRY_BUDGET_SECONDS: u64 = 300;
// Bound upstream pressure while allowing large PDFs to advance across windows.
// Single-page rescue stays separately serialized below.
//
// 智谱开放平台对 GLM-OCR 的并发上限是 2；取 3 会稳定触发 1302
// "已达到速率限制"，大 PDF 因批次多而必然撞上（小文件批次少，看起来正常）。
// 与上游上限保持一致，另配最小请求间隔与限流退避作为二次保护。
pub(crate) const GLM_OCR_MAX_CONCURRENCY: usize = 2;
// 单任务内部仍限制为 2，避免一个大文件在有其他入口等待时制造更多本地任务。
// 账户级硬上限由 GLM_OCR_PERMITS 负责，二者语义不同且必须同时保留。
pub(crate) const OCR_BATCH_CONCURRENCY: usize = 2;
const FULL_DOCUMENT_BEST_EFFORT: bool = false;
const PAGE_RANGE_BEST_EFFORT: bool = true;
// GLM 侧此前完全没有节流，串行时靠单请求耗时天然限速；并发后必须显式补上。
const GLM_MIN_REQUEST_INTERVAL_MS: u64 = 400;
const GLM_RATE_LIMIT_MAX_RETRIES: u32 = 3;
const PROGRESS_HEARTBEAT_INTERVAL_SECONDS: u64 = 5;
const MAX_OCR_INPUT_BYTES: u64 = 20 * 1024 * 1024;
const PDF_PAGE_FOOTER_HEIGHT: f64 = 32.0;
const PDF_PAGE_FOOTER_FONT_SIZE: f64 = 11.0;
const PDF_PAGE_FOOTER_BASELINE_OFFSET: f64 = 10.0;

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PdfPageReadCompleteness {
    BestEffort,
    Required,
}

impl PdfPageReadCompleteness {
    fn best_effort(self) -> bool {
        matches!(self, Self::BestEffort)
    }
}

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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub diagnostics: Option<PdfReadDiagnostics>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct PdfReadDiagnostics {
    pub requested_pages: u32,
    pub checkpoint_hit_pages: u32,
    pub native_pages_extracted: u32,
    pub ocr_batch_tasks: u32,
    pub ocr_pages_persisted: u32,
    pub multi_page_boundary_complete_batches: u32,
    pub multi_page_boundary_incomplete_batches: u32,
    pub single_page_retry_attempts: u32,
    pub single_page_retry_successes: u32,
    pub elapsed_ms: u64,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DocumentReadProgressPayload {
    request_id: String,
    stage: String,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    completed_pages: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    total_pages: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    elapsed_ms: Option<u64>,
}

#[cfg(test)]
pub(crate) const DOCUMENT_READ_PROGRESS_FIELD_NAMES: &[&str] = &[
    "requestId",
    "stage",
    "message",
    "completedPages",
    "totalPages",
    "elapsedMs",
];

#[derive(Debug, Clone)]
struct PdfProgressState {
    completed_pages: Arc<AtomicU32>,
    total_pages: u32,
}

impl PdfProgressState {
    fn new(completed_pages: u32, total_pages: u32) -> Self {
        Self {
            completed_pages: Arc::new(AtomicU32::new(completed_pages.min(total_pages))),
            total_pages,
        }
    }

    fn completed_pages(&self) -> u32 {
        self.completed_pages
            .load(Ordering::Acquire)
            .min(self.total_pages)
    }

    fn set_completed_pages(&self, completed_pages: u32) {
        self.completed_pages
            .fetch_max(completed_pages.min(self.total_pages), Ordering::AcqRel);
    }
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
/// 智谱开放平台账户级 GLM-OCR 在途请求上限。所有入口共用同一组许可。
static GLM_OCR_PERMITS: Semaphore = Semaphore::const_new(GLM_OCR_MAX_CONCURRENCY);
static GLM_OCR_PERF_ENABLED: OnceLock<bool> = OnceLock::new();
static GLM_OCR_CONCURRENCY_METRICS: OnceLock<Mutex<GlmConcurrencyMetrics>> = OnceLock::new();
/// 下一次 GLM 请求最早可发出的时刻。并发批次共用，串成最小间隔的请求节奏。
static GLM_NEXT_REQUEST_AT: Mutex<Option<Instant>> = Mutex::new(None);

struct GlmConcurrencyMetrics {
    active: u32,
    last_changed: Instant,
    weighted_active_micros: u128,
}

#[derive(Clone, Copy)]
struct GlmConcurrencySnapshot {
    at: Instant,
    weighted_active_micros: u128,
}

fn glm_ocr_perf_enabled() -> bool {
    *GLM_OCR_PERF_ENABLED.get_or_init(|| {
        std::env::var("ZHENGUO_OCR_PERF_METRICS")
            .map(|value| {
                matches!(
                    value.trim().to_ascii_lowercase().as_str(),
                    "1" | "true" | "on"
                )
            })
            .unwrap_or(false)
    })
}

fn update_glm_concurrency_metrics(delta: i32) -> Option<GlmConcurrencySnapshot> {
    if !glm_ocr_perf_enabled() {
        return None;
    }
    let metrics = GLM_OCR_CONCURRENCY_METRICS.get_or_init(|| {
        Mutex::new(GlmConcurrencyMetrics {
            active: 0,
            last_changed: Instant::now(),
            weighted_active_micros: 0,
        })
    });
    let mut metrics = metrics.lock().ok()?;
    let now = Instant::now();
    metrics.weighted_active_micros +=
        now.duration_since(metrics.last_changed).as_micros() * u128::from(metrics.active);
    metrics.last_changed = now;
    metrics.active = if delta >= 0 {
        metrics.active.saturating_add(delta as u32)
    } else {
        metrics.active.saturating_sub(delta.unsigned_abs())
    };
    Some(GlmConcurrencySnapshot {
        at: now,
        weighted_active_micros: metrics.weighted_active_micros,
    })
}

fn snapshot_glm_concurrency_metrics() -> Option<GlmConcurrencySnapshot> {
    update_glm_concurrency_metrics(0)
}

struct GlmInFlightMetricsGuard {
    enabled: bool,
}

impl GlmInFlightMetricsGuard {
    fn start() -> Self {
        Self {
            enabled: update_glm_concurrency_metrics(1).is_some(),
        }
    }
}

impl Drop for GlmInFlightMetricsGuard {
    fn drop(&mut self) {
        if self.enabled {
            update_glm_concurrency_metrics(-1);
        }
    }
}

struct GlmOcrPerfRecorder {
    upstream_micros: AtomicU64,
    succeeded: AtomicBool,
}

struct GlmUpstreamTimer {
    recorder: Option<Arc<GlmOcrPerfRecorder>>,
    started_at: Instant,
}

impl GlmUpstreamTimer {
    fn start(recorder: Option<Arc<GlmOcrPerfRecorder>>) -> Self {
        Self {
            recorder,
            started_at: Instant::now(),
        }
    }
}

impl Drop for GlmUpstreamTimer {
    fn drop(&mut self) {
        if let Some(recorder) = &self.recorder {
            recorder.record_upstream(self.started_at.elapsed());
        }
    }
}

struct GlmOcrPerfGuard {
    request_id: String,
    page_count: usize,
    input_bytes: usize,
    started_at: Instant,
    concurrency_start: GlmConcurrencySnapshot,
    queue_wait_micros: AtomicU64,
    recorder: Arc<GlmOcrPerfRecorder>,
}

impl GlmOcrPerfGuard {
    fn new(request_id: &str, page_count: usize, input_bytes: usize) -> Option<Self> {
        if !glm_ocr_perf_enabled() {
            return None;
        }
        Some(Self {
            request_id: request_id.to_string(),
            page_count,
            input_bytes,
            started_at: Instant::now(),
            concurrency_start: snapshot_glm_concurrency_metrics()?,
            queue_wait_micros: AtomicU64::new(0),
            recorder: Arc::new(GlmOcrPerfRecorder {
                upstream_micros: AtomicU64::new(0),
                succeeded: AtomicBool::new(false),
            }),
        })
    }

    fn record_queue_wait(&self, duration: Duration) {
        self.queue_wait_micros.store(
            duration.as_micros().min(u128::from(u64::MAX)) as u64,
            Ordering::Release,
        );
    }

    fn recorder(&self) -> Arc<GlmOcrPerfRecorder> {
        Arc::clone(&self.recorder)
    }

    fn mark_succeeded(&self) {
        self.recorder.succeeded.store(true, Ordering::Release);
    }
}

impl GlmOcrPerfRecorder {
    fn record_upstream(&self, duration: Duration) {
        self.upstream_micros.fetch_add(
            duration.as_micros().min(u128::from(u64::MAX)) as u64,
            Ordering::AcqRel,
        );
    }
}

impl Drop for GlmOcrPerfGuard {
    fn drop(&mut self) {
        let elapsed_micros = self.started_at.elapsed().as_micros();
        let queue_micros = u128::from(self.queue_wait_micros.load(Ordering::Acquire));
        let upstream_micros = u128::from(self.recorder.upstream_micros.load(Ordering::Acquire));
        let scheduling_micros = elapsed_micros.saturating_sub(queue_micros + upstream_micros);
        let concurrency_end = snapshot_glm_concurrency_metrics().unwrap_or(self.concurrency_start);
        let concurrency_elapsed = concurrency_end
            .at
            .duration_since(self.concurrency_start.at)
            .as_micros()
            .max(1);
        let average_in_flight = concurrency_end
            .weighted_active_micros
            .saturating_sub(self.concurrency_start.weighted_active_micros)
            as f64
            / concurrency_elapsed as f64;
        eprintln!(
            "[ocr-perf] request={} pages={} bytes={} queue_ms={} upstream_ms={} scheduling_ms={} elapsed_ms={} avg_in_flight={:.2} outcome={}",
            self.request_id,
            self.page_count,
            self.input_bytes,
            queue_micros / 1_000,
            upstream_micros / 1_000,
            scheduling_micros / 1_000,
            elapsed_micros / 1_000,
            average_in_flight,
            if self.recorder.succeeded.load(Ordering::Acquire) { "ok" } else { "error-or-cancel" },
        );
    }
}

/// 让并发批次之间保持最小请求间隔。上游按并发数与频率双重限流，仅靠
/// 并发上限不足以避免瞬时突发。
async fn throttle_glm_requests(
    cancel_state: &DocumentCancelState,
    request_id: &str,
) -> Result<(), OcrFailure> {
    loop {
        check_document_cancelled(cancel_state, request_id).map_err(|_| OcrFailure::aborted())?;
        let wait = {
            let Ok(mut next) = GLM_NEXT_REQUEST_AT.lock() else {
                // 锁损坏时不阻断 OCR：放弃节流也好过让整份文档失败。
                return Ok(());
            };
            let now = Instant::now();
            match *next {
                Some(target) if target > now => Some(target.duration_since(now)),
                _ => {
                    *next = Some(now + Duration::from_millis(GLM_MIN_REQUEST_INTERVAL_MS));
                    None
                }
            }
        };
        match wait {
            Some(duration) => tokio::time::sleep(duration).await,
            None => return Ok(()),
        }
    }
}

async fn acquire_glm_ocr_permit<'a>(
    permits: &'a Semaphore,
    cancel_state: &DocumentCancelState,
    request_id: &str,
) -> Result<SemaphorePermit<'a>, OcrFailure> {
    tokio::select! {
        permit = permits.acquire() => permit.map_err(|_| {
            OcrFailure::new(
                OcrFailureKind::Transient,
                "UPSTREAM_FAILURE: GLM-OCR 全局并发许可已关闭。",
            )
        }),
        _ = wait_until_document_cancelled(cancel_state, request_id) => Err(OcrFailure::aborted()),
    }
}

/// 命中限流后把节流窗口整体后推，让所有并发批次一起让路，
/// 而不是各自退避后再次同时冲上去。
fn defer_glm_requests(delay: Duration) {
    if let Ok(mut next) = GLM_NEXT_REQUEST_AT.lock() {
        let target = Instant::now() + delay;
        *next = Some(match *next {
            Some(existing) if existing > target => existing,
            _ => target,
        });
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
    /// Recognised text with no usable page boundary. Reported to the reader but
    /// never persisted as any page's content.
    unattributed_text: Option<String>,
}

#[derive(Debug)]
struct PreparedPdfOcrBatchTask {
    prepared_window: Arc<PreparedPdfOcrWindow>,
    bytes: Vec<u8>,
    input_bytes: usize,
    pages: Vec<u32>,
    split_depth: u8,
    retry_deadline: Instant,
    page_label: String,
}

#[derive(Debug)]
struct PendingPdfOcrRetries {
    prepared_window: Arc<PreparedPdfOcrWindow>,
    pages: Vec<u32>,
    retry_deadline: Instant,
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
    let timeout = remaining.min(Duration::from_secs(OCR_SINGLE_PAGE_RETRY_TIMEOUT_SECONDS));
    tokio::time::timeout(timeout, future)
        .await
        .map_err(|_| OcrRetryBudgetError::TimedOut(timeout.as_secs()))
}

#[derive(Debug, Clone, Default)]
struct PdfOcrRouteState {
    glm_authentication_failed: Arc<AtomicBool>,
}

impl PdfOcrRouteState {
    fn should_try_glm(&self, config: &OcrConfig) -> bool {
        !self.glm_authentication_failed.load(Ordering::Acquire) && config.glm.is_some()
    }

    fn record_glm_failure(&self, failure_kind: OcrFailureKind, has_baidu: bool) {
        if has_baidu && failure_kind == OcrFailureKind::Authentication {
            self.glm_authentication_failed
                .store(true, Ordering::Release);
        }
    }
}

fn buffer_unordered_tasks<I, F, Fut, Output>(
    items: I,
    concurrency: usize,
    worker: F,
) -> impl futures::Stream<Item = Output>
where
    I: IntoIterator,
    F: FnMut(I::Item) -> Fut,
    Fut: std::future::Future<Output = Output>,
{
    stream::iter(items)
        .map(worker)
        .buffer_unordered(concurrency.max(1))
}

async fn await_with_progress_heartbeat<F, T, H>(future: F, mut heartbeat: H) -> T
where
    F: std::future::Future<Output = T>,
    H: FnMut(u64),
{
    tokio::pin!(future);
    let started = Instant::now();
    let mut interval =
        tokio::time::interval(Duration::from_secs(PROGRESS_HEARTBEAT_INTERVAL_SECONDS));
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    interval.tick().await;
    loop {
        tokio::select! {
            output = &mut future => return output,
            _ = interval.tick() => heartbeat(started.elapsed().as_millis() as u64),
        }
    }
}

fn completed_pdf_page_count(
    pages: &BTreeMap<u32, PdfPageCheckpoint>,
    first_page: u32,
    last_page: u32,
    prefer_ocr: bool,
) -> u32 {
    (first_page..=last_page)
        .filter(|page_number| checkpoint_page_satisfies(pages, *page_number, prefer_ocr))
        .count() as u32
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

fn fallback_request_id(prefix: &str) -> String {
    format!("{}-{}", prefix, Uuid::new_v4())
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
    authorized_roots: State<'_, AuthorizedCaseRoots>,
    path: String,
    case_path: Option<String>,
    request_id: Option<String>,
    ocr_config: Option<OcrConfig>,
    prefer_ocr: Option<bool>,
) -> Result<DocumentReadResult, String> {
    let path = resolve_authorized_path(
        &authorized_roots,
        Path::new(&path),
        AuthorizedPathAccess::Read,
    )?
    .to_string_lossy()
    .into_owned();
    let request_id = request_id.unwrap_or_else(|| fallback_request_id("document-read"));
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
                FULL_DOCUMENT_BEST_EFFORT,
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
        diagnostics: None,
    })
}

fn checkpoint_page_satisfies(
    pages: &BTreeMap<u32, PdfPageCheckpoint>,
    page_number: u32,
    prefer_ocr: bool,
) -> bool {
    pages
        .get(&page_number)
        .is_some_and(|page| !prefer_ocr || page.source == PdfPageTextSource::Ocr)
}

fn build_pdf_read_result(
    first_page: u32,
    last_page: u32,
    pages: &BTreeMap<u32, PdfPageCheckpoint>,
    remaining_pages: &[u32],
    checkpoint_hit_pages: Vec<u32>,
    warnings: Vec<String>,
    diagnostics: Option<PdfReadDiagnostics>,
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
        diagnostics,
    }
}

fn extend_unresolved_boundary_warnings(
    warnings: &mut Vec<String>,
    deferred: Vec<(Vec<u32>, Vec<String>)>,
    remaining_pages: &[u32],
) {
    let remaining = remaining_pages.iter().copied().collect::<HashSet<_>>();
    for (affected_pages, messages) in deferred {
        if affected_pages
            .iter()
            .any(|page_number| remaining.contains(page_number))
        {
            warnings.extend(messages);
        }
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
    best_effort: bool,
) -> Result<DocumentReadResult, String> {
    let read_started_at = Instant::now();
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
    let mut deferred_boundary_warnings = Vec::new();
    let ocr_route_state = PdfOcrRouteState::default();
    let checkpoint_hit_pages = (first_page..=last_page)
        .filter(|page_number| {
            checkpoint_page_satisfies(&checkpoint.pages, *page_number, prefer_ocr)
        })
        .collect::<Vec<_>>();
    let mut diagnostics = PdfReadDiagnostics {
        requested_pages: requested_page_count,
        checkpoint_hit_pages: checkpoint_hit_pages.len() as u32,
        ..PdfReadDiagnostics::default()
    };
    let progress_state = PdfProgressState::new(
        completed_pdf_page_count(&checkpoint.pages, first_page, last_page, prefer_ocr),
        requested_page_count,
    );

    if !prefer_ocr {
        let native_pending = (first_page..=last_page)
            .filter(|page_number| !checkpoint.pages.contains_key(page_number))
            .collect::<Vec<_>>();
        let total_batches = native_pending.len().div_ceil(PDF_PAGE_BATCH_SIZE);
        for (batch_index, pages) in native_pending.chunks(PDF_PAGE_BATCH_SIZE).enumerate() {
            check_document_cancelled(cancel_state, request_id)?;
            emit_pdf_progress(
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
                &progress_state,
                None,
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
                    diagnostics.native_pages_extracted =
                        diagnostics.native_pages_extracted.saturating_add(1);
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
            progress_state.set_completed_pages(completed_pdf_page_count(
                &checkpoint.pages,
                first_page,
                last_page,
                prefer_ocr,
            ));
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
            let page_windows = ocr_pending
                .clone()
                .chunks(PDF_PAGE_BATCH_SIZE)
                .map(<[u32]>::to_vec)
                .collect::<Vec<_>>();
            let total_windows = page_windows.len();
            let single_page_retry_lock = Arc::new(tokio::sync::Mutex::new(()));

            for (group_index, window_group) in
                page_windows.chunks(OCR_BATCH_CONCURRENCY).enumerate()
            {
                let mut batch_tasks = Vec::new();
                for (group_offset, page_window) in window_group.iter().enumerate() {
                    check_document_cancelled(cancel_state, request_id)?;
                    let window_index = group_index * OCR_BATCH_CONCURRENCY + group_offset;
                    emit_pdf_progress(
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
                        &progress_state,
                        None,
                    );
                    let source_path = path.clone();
                    let prepare_first_page = page_window.first().copied().unwrap_or(1);
                    let prepare_last_page = page_window.last().copied().unwrap_or(1);
                    let page_window = page_window.clone();
                    let prepare_task = tauri::async_runtime::spawn_blocking(move || {
                        let prepared =
                            prepare_pdf_ocr_window(Path::new(&source_path), &page_window)?;
                        let build_result = prepared.build_batches()?;
                        Ok::<_, String>((prepared, build_result))
                    });
                    let prepare_progress = progress_state.clone();
                    let prepare_result = tokio::select! {
                        result = await_with_progress_heartbeat(prepare_task, |elapsed_ms| {
                            emit_pdf_progress(
                                window,
                                request_id,
                                "pdf-ocr-prepare",
                                &format!(
                                    "正在生成第 {}-{} 页 OCR 批次（已等待 {} 秒，预计耗时较长）...",
                                    prepare_first_page,
                                    prepare_last_page,
                                    elapsed_ms / 1_000,
                                ),
                                &prepare_progress,
                                Some(elapsed_ms),
                            );
                        }) => result,
                        _ = wait_until_document_cancelled(cancel_state, request_id) => {
                            return Err("ABORTED: aborted".to_string());
                        }
                    };
                    let (prepared_window, build_result) = prepare_result
                        .map_err(|error| format!("FILE_IO: OCR 批次生成线程失败：{}", error))??;
                    let prepared_window = Arc::new(prepared_window);
                    for (page_number, reason) in build_result.skipped_pages {
                        warnings.push(format!("PDF 第 {} 页：{}", page_number, reason));
                    }
                    diagnostics.ocr_batch_tasks = diagnostics
                        .ocr_batch_tasks
                        .saturating_add(build_result.batches.len() as u32);
                    for batch in build_result.batches {
                        let page_label = if batch.pages.len() == 1 {
                            format!("第 {} 页", batch.pages[0])
                        } else {
                            format!(
                                "第 {}-{} 页",
                                batch.pages.first().copied().unwrap_or(1),
                                batch.pages.last().copied().unwrap_or(1),
                            )
                        };
                        batch_tasks.push(PreparedPdfOcrBatchTask {
                            prepared_window: Arc::clone(&prepared_window),
                            input_bytes: batch.bytes.len(),
                            bytes: batch.bytes,
                            pages: batch.pages,
                            split_depth: batch.split_depth,
                            retry_deadline: Instant::now(),
                            page_label,
                        });
                    }
                }

                let retry_deadline =
                    Instant::now() + Duration::from_secs(OCR_WINDOW_RETRY_BUDGET_SECONDS);
                for task in &mut batch_tasks {
                    task.retry_deadline = retry_deadline;
                }
                let config_ref = &config;
                let batch_results =
                    buffer_unordered_tasks(batch_tasks, OCR_BATCH_CONCURRENCY, |mut task| {
                        let route_state = &ocr_route_state;
                        let retry_lock = &single_page_retry_lock;
                        let progress = &progress_state;
                        async move {
                            let bytes = std::mem::take(&mut task.bytes);
                            let start_message = format!("正在识别 PDF {}...", task.page_label);
                            let result = perform_pdf_ocr_batch(
                                window,
                                cancel_state,
                                request_id,
                                &task.prepared_window,
                                bytes,
                                &task.pages,
                                config_ref,
                                route_state,
                                progress,
                                &start_message,
                                task.retry_deadline,
                                retry_lock,
                            )
                            .await;
                            (task, result)
                        }
                    });
                futures::pin_mut!(batch_results);
                let mut pending_retries = Vec::new();
                let mut fatal_error = None;

                while let Some((task, result)) = batch_results.next().await {
                    let output = match result {
                        Ok(output) => output,
                        Err(error) if has_error_code(&error, ABORTED) => {
                            fatal_error.get_or_insert(error);
                            continue;
                        }
                        Err(error) if best_effort => {
                            warnings.push(format!(
                                "PDF {} OCR 未完成，本次返回已写入 checkpoint 的页面：{}",
                                task.page_label, error
                            ));
                            continue;
                        }
                        Err(error) => {
                            fatal_error.get_or_insert(error);
                            continue;
                        }
                    };
                    if let Some(warning) = &output.warning {
                        warnings.push(warning.clone());
                    }
                    diagnostics.single_page_retry_attempts = diagnostics
                        .single_page_retry_attempts
                        .saturating_add(output.single_page_retries.len() as u32);
                    diagnostics.single_page_retry_successes =
                        diagnostics.single_page_retry_successes.saturating_add(
                            output
                                .single_page_retries
                                .iter()
                                .filter(|page_number| output.pages.contains_key(page_number))
                                .count() as u32,
                        );
                    diagnostics.ocr_pages_persisted = diagnostics
                        .ocr_pages_persisted
                        .saturating_add(output.pages.len() as u32);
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

                    // This is the only concurrent-result collection point.
                    // Persist each paid/successful batch before considering
                    // cancellation, peer failures, or serial page rescue.
                    persist_pdf_checkpoint(&checkpoint_path, &checkpoint, "OCR ").await?;
                    progress_state.set_completed_pages(completed_pdf_page_count(
                        &checkpoint.pages,
                        first_page,
                        last_page,
                        prefer_ocr,
                    ));
                    emit_pdf_progress(
                        window,
                        request_id,
                        "pdf-ocr-progress",
                        &format!("PDF {}识别结果已写入检查点。", task.page_label),
                        &progress_state,
                        None,
                    );

                    let missing = task
                        .pages
                        .iter()
                        .copied()
                        .filter(|page_number| {
                            !checkpoint_page_satisfies(&checkpoint.pages, *page_number, prefer_ocr)
                        })
                        .collect::<Vec<_>>();
                    let mut boundary_warnings = Vec::new();
                    if task.pages.len() > 1 {
                        if missing.is_empty() {
                            diagnostics.multi_page_boundary_complete_batches = diagnostics
                                .multi_page_boundary_complete_batches
                                .saturating_add(1);
                        } else {
                            diagnostics.multi_page_boundary_incomplete_batches = diagnostics
                                .multi_page_boundary_incomplete_batches
                                .saturating_add(1);
                        }
                    }
                    if !missing.is_empty() {
                        boundary_warnings.push(format!(
                            "OCR 诊断：request={}，source={}，strategy=scan-dominant-begin-end-boundary，期望页={}，检测标记={}，解析页={}，missing={}，响应={}字符，backend={}，输入={:.1}MiB，拆分层级={}，checkpoint已完成={}页。",
                            request_id,
                            anonymous_source_id(&path),
                            task.pages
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
                            task.input_bytes as f64 / 1_048_576.0,
                            task.split_depth,
                            checkpoint.pages.len(),
                        ));
                    }
                    // The provider did recognise body text, but the multi-page
                    // BEGIN/END contract was incomplete or ambiguous. Report it
                    // instead of dropping it, never as any page's content.
                    if let Some(text) = output.unattributed_text.as_ref() {
                        boundary_warnings.push(format!(
                            "本批次识别出 {} 字符正文，但未形成完整、严格有序的 BEGIN/END 页边界，无法确定各段属于第几页；以下内容不得作为“第 X 页载明”的依据：\n{}",
                            text.chars().count(),
                            text
                        ));
                    }
                    if best_effort {
                        warnings.extend(boundary_warnings);
                    } else if !boundary_warnings.is_empty() {
                        deferred_boundary_warnings.push((missing.clone(), boundary_warnings));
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
                        let pages = missing
                            .into_iter()
                            .filter(|page_number| {
                                if output.single_page_retries.contains(page_number) {
                                    warnings.push(format!(
                                        "PDF 第 {} 页已完成一次受控单页补救，仍未返回可用正文。",
                                        page_number
                                    ));
                                    false
                                } else {
                                    true
                                }
                            })
                            .collect::<Vec<_>>();
                        if !pages.is_empty() {
                            pending_retries.push(PendingPdfOcrRetries {
                                prepared_window: task.prepared_window,
                                pages,
                                retry_deadline: task.retry_deadline,
                            });
                        }
                    }
                }

                if let Some(error) = fatal_error {
                    return Err(error);
                }

                // Missing-page recovery is intentionally outside the
                // concurrent stream: only one rescue request is ever in flight.
                for pending in pending_retries {
                    for page_number in pending.pages {
                        check_document_cancelled(cancel_state, request_id)?;
                        let remaining_budget = pending
                            .retry_deadline
                            .saturating_duration_since(Instant::now());
                        if remaining_budget.is_zero() {
                            warnings.push(format!(
                                "PDF 第 {} 页未补齐：本窗口单页补救已达到 {} 秒总预算。",
                                page_number, OCR_WINDOW_RETRY_BUDGET_SECONDS
                            ));
                            break;
                        }
                        let retry_timeout = remaining_budget
                            .min(Duration::from_secs(OCR_SINGLE_PAGE_RETRY_TIMEOUT_SECONDS));
                        let provider = if ocr_route_state.should_try_glm(&config) {
                            "GLM-OCR".to_string()
                        } else {
                            config
                                .baidu
                                .as_ref()
                                .map(|baidu| baidu.mode.backend_id().to_string())
                                .unwrap_or_else(|| "OCR".to_string())
                        };
                        emit_pdf_progress(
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
                            &progress_state,
                            None,
                        );
                        let retry_window = Arc::clone(&pending.prepared_window);
                        diagnostics.single_page_retry_attempts =
                            diagnostics.single_page_retry_attempts.saturating_add(1);
                        let retry_bytes = tauri::async_runtime::spawn_blocking(move || {
                            retry_window.build_pdf_bytes(&[page_number])
                        })
                        .await
                        .map_err(|error| {
                            format!("FILE_IO: 单页 OCR 输入生成线程失败：{}", error)
                        })??;
                        let retry_pages = [page_number];
                        let retry_message = format!("正在重新识别 PDF 第 {} 页...", page_number);
                        let retry_future = perform_pdf_ocr_batch(
                            window,
                            cancel_state,
                            request_id,
                            &pending.prepared_window,
                            retry_bytes,
                            &retry_pages,
                            &config,
                            &ocr_route_state,
                            &progress_state,
                            &retry_message,
                            pending.retry_deadline,
                            &single_page_retry_lock,
                        );
                        let retry_output =
                            match await_with_ocr_retry_budget(pending.retry_deadline, retry_future)
                                .await
                            {
                                Ok(Ok(output)) => output,
                                Ok(Err(error)) if has_error_code(&error, ABORTED) => {
                                    return Err(error)
                                }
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
                                        page_number, timeout_seconds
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
                            diagnostics.single_page_retry_successes =
                                diagnostics.single_page_retry_successes.saturating_add(1);
                            diagnostics.ocr_pages_persisted =
                                diagnostics.ocr_pages_persisted.saturating_add(1);
                            let backend = retry_output.backend_for_page(page_number).to_string();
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
                            progress_state.set_completed_pages(completed_pdf_page_count(
                                &checkpoint.pages,
                                first_page,
                                last_page,
                                prefer_ocr,
                            ));
                        } else {
                            warnings.push(format!(
                                "PDF 第 {} 页单页补救已完成，但未返回可用正文。",
                                page_number
                            ));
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
    extend_unresolved_boundary_warnings(&mut warnings, deferred_boundary_warnings, &ocr_pending);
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

    progress_state.set_completed_pages(completed_pdf_page_count(
        &checkpoint.pages,
        first_page,
        last_page,
        prefer_ocr,
    ));
    emit_pdf_progress(
        window,
        request_id,
        "completed",
        &format!(
            "PDF 分页处理完成：已提取 {}/{} 页。",
            requested_page_count - ocr_pending.len() as u32,
            requested_page_count
        ),
        &progress_state,
        None,
    );
    diagnostics.elapsed_ms = read_started_at.elapsed().as_millis().min(u64::MAX as u128) as u64;
    Ok(build_pdf_read_result(
        first_page,
        last_page,
        &checkpoint.pages,
        &ocr_pending,
        checkpoint_hit_pages,
        warnings,
        Some(diagnostics),
    ))
}

#[tauri::command]
pub async fn read_pdf_pages_as_markdown(
    window: WebviewWindow,
    cancel_state: State<'_, DocumentCancelState>,
    checkpoint_locks: State<'_, PdfCheckpointLocks>,
    authorized_roots: State<'_, AuthorizedCaseRoots>,
    path: String,
    case_path: Option<String>,
    start_page: u32,
    end_page: u32,
    completeness: Option<PdfPageReadCompleteness>,
    request_id: Option<String>,
    ocr_config: Option<OcrConfig>,
    prefer_ocr: Option<bool>,
) -> Result<DocumentReadResult, String> {
    let path = resolve_authorized_path(
        &authorized_roots,
        Path::new(&path),
        AuthorizedPathAccess::Read,
    )?
    .to_string_lossy()
    .into_owned();
    let request_id = request_id.unwrap_or_else(|| fallback_request_id("pdf-pages"));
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
        completeness
            .map(PdfPageReadCompleteness::best_effort)
            .unwrap_or(PAGE_RANGE_BEST_EFFORT),
    )
    .await;
    cancel_state.clear(&request_id);
    result
}

async fn extract_structured_markdown(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || preprocess_file_unchecked(path))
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
            None,
            1,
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
                    diagnostics: None,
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
                    diagnostics: None,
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
        diagnostics: None,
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
    progress: &PdfProgressState,
    retry_deadline: Instant,
    single_page_retry_lock: &Arc<tokio::sync::Mutex<()>>,
) -> Result<(BaiduOcrOutput, Option<String>, HashSet<u32>), String> {
    let cancelled = || cancel_state.is_cancelled(request_id);
    let baidu_started = Instant::now();
    let on_baidu_poll = |poll_count: u32| {
        let elapsed_ms = baidu_started.elapsed().as_millis() as u64;
        emit_pdf_progress(
            window,
            request_id,
            "ocr-wait",
            &format!(
                "仍在等待百度解析（第 {} 次轮询，已等待 {} 秒）...",
                poll_count,
                elapsed_ms / 1_000,
            ),
            progress,
            Some(elapsed_ms),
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

    let _single_page_guard = tokio::select! {
        guard = single_page_retry_lock.lock() => guard,
        _ = wait_until_document_cancelled(cancel_state, request_id) => {
            return Err("ABORTED: aborted".to_string());
        }
    };

    let mut combined = BTreeMap::new();
    let mut backend = config.mode.backend_id().to_string();
    let mut page_backends = BTreeMap::new();
    let mut retry_warnings = Vec::new();
    let mut single_page_retries = HashSet::new();
    for page_number in pages {
        check_document_cancelled(cancel_state, request_id)?;
        let page = *page_number;
        let retry_window = Arc::clone(prepared_window);
        let single_bytes =
            tauri::async_runtime::spawn_blocking(move || retry_window.build_pdf_bytes(&[page]))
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
                        page, timeout_seconds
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
    route_state: &PdfOcrRouteState,
    progress: &PdfProgressState,
    start_message: &str,
    retry_deadline: Instant,
    single_page_retry_lock: &Arc<tokio::sync::Mutex<()>>,
) -> Result<PdfOcrOutput, String> {
    check_document_cancelled(cancel_state, request_id)?;
    emit_pdf_progress(
        window,
        request_id,
        "ocr-start",
        start_message,
        progress,
        None,
    );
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
            Some(progress),
            pages.len(),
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
                    unattributed_text: parsed_result.unattributed_text,
                });
            }
            Err(error) if error.kind == OcrFailureKind::Aborted => return Err(error.message),
            Err(error) if should_fallback_to_baidu(error.kind, baidu_fallback.is_some()) => {
                route_state.record_glm_failure(error.kind, baidu_fallback.is_some());
                emit_pdf_progress(
                    window,
                    request_id,
                    "ocr-fallback",
                    glm_fallback_progress_message(error.kind),
                    progress,
                    None,
                );
                let (output, baidu_warning, single_page_retries) = perform_baidu_pdf_batch(
                    window,
                    cancel_state,
                    request_id,
                    prepared_window,
                    &bytes,
                    pages,
                    baidu_fallback.expect("checked above"),
                    progress,
                    retry_deadline,
                    single_page_retry_lock,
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
                        Some(warning) => {
                            format!("{}；{}", glm_fallback_warning(error.kind, true), warning)
                        }
                        None => glm_fallback_warning(error.kind, true),
                    }),
                    single_page_retries,
                    unattributed_text: None,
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
        progress,
        retry_deadline,
        single_page_retry_lock,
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
        unattributed_text: None,
    })
}

async fn request_glm_ocr_bytes(
    window: &WebviewWindow,
    cancel_state: &DocumentCancelState,
    request_id: &str,
    bytes: Vec<u8>,
    mime_type: &str,
    config: &GlmOcrConfig,
    progress: Option<&PdfProgressState>,
    page_count: usize,
) -> Result<String, OcrFailure> {
    let input_bytes = bytes.len();
    check_document_cancelled(cancel_state, request_id).map_err(|_| OcrFailure::aborted())?;
    emit_ocr_progress(
        window,
        request_id,
        "ocr-encode",
        "正在编码文件并准备请求 GLM-OCR...",
        progress,
        None,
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
    let perf = GlmOcrPerfGuard::new(request_id, page_count, input_bytes);
    let permit_wait_started = Instant::now();
    // 编码等 CPU 工作在许可之外完成；许可只覆盖等待节流、网络往返与响应解析。
    // RAII guard 会在成功、错误、超时和取消路径自动归还许可。
    let permit = acquire_glm_ocr_permit(&GLM_OCR_PERMITS, cancel_state, request_id).await;
    if let Some(perf) = &perf {
        perf.record_queue_wait(permit_wait_started.elapsed());
    }
    let _permit = permit?;
    let _in_flight_metrics = GlmInFlightMetricsGuard::start();
    check_document_cancelled(cancel_state, request_id).map_err(|_| OcrFailure::aborted())?;
    emit_ocr_progress(
        window,
        request_id,
        "ocr-request",
        "文件已提交，正在等待 GLM-OCR 返回结果...",
        progress,
        Some(0),
    );

    let client = glm_ocr_http_client()?;
    let perf_recorder = perf.as_ref().map(GlmOcrPerfGuard::recorder);
    let request = async {
        let mut rate_limit_retries = 0_u32;
        loop {
            throttle_glm_requests(cancel_state, request_id).await?;
            let upstream_timer = GlmUpstreamTimer::start(perf_recorder.clone());
            let response = client
                .post(&config.api_url)
                .bearer_auth(&config.api_key)
                .json(&json!({
                    "model": config.model,
                    "file": &data_uri,
                }))
                .send()
                .await
                .map_err(glm_request_error)?;
            if !response.status().is_success() {
                let status = response.status();
                let body = response.text().await.unwrap_or_default();
                drop(upstream_timer);
                let failure = glm_http_error(status, &body);
                // 限流是可自愈的：退避后重试，并把整个节流窗口后推，
                // 否则并发批次会在同一时刻再次撞上限流。
                if is_glm_rate_limited(status, &body)
                    && rate_limit_retries < GLM_RATE_LIMIT_MAX_RETRIES
                {
                    let delay = Duration::from_secs(2_u64 << rate_limit_retries);
                    rate_limit_retries += 1;
                    defer_glm_requests(delay);
                    emit_ocr_progress(
                        window,
                        request_id,
                        "ocr-wait",
                        &format!(
                            "GLM-OCR 触发速率限制，{} 秒后重试（第 {}/{} 次）...",
                            delay.as_secs(),
                            rate_limit_retries,
                            GLM_RATE_LIMIT_MAX_RETRIES,
                        ),
                        progress,
                        None,
                    );
                    tokio::time::sleep(delay).await;
                    continue;
                }
                return Err(failure);
            }
            let payload = response.json::<GlmOcrResponse>().await.map_err(|error| {
                OcrFailure::new(
                    OcrFailureKind::Transient,
                    format!("UPSTREAM_FAILURE: 解析 GLM-OCR 响应失败：{}", error),
                )
            });
            drop(upstream_timer);
            return payload;
        }
    };
    let payload = tokio::select! {
        payload = await_with_progress_heartbeat(request, |elapsed_ms| {
            emit_ocr_progress(
                window,
                request_id,
                "ocr-wait",
                &format!(
                    "正在等待 GLM-OCR 返回（已等待 {} 秒 / 上限 {} 秒）...",
                    elapsed_ms / 1_000,
                    OCR_REQUEST_TIMEOUT_SECONDS,
                ),
                progress,
                Some(elapsed_ms),
            );
        }) => payload?,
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

    if let Some(perf) = &perf {
        perf.mark_succeeded();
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

/// 上游限流的识别。智谱返回 HTTP 200 携带业务错误码 1302 的情况也在内，
/// 文案形如“您的账户已达到速率限制，请您控制请求频率”。
fn is_glm_rate_limited(status: reqwest::StatusCode, body: &str) -> bool {
    let normalized = body.to_ascii_lowercase();
    status == reqwest::StatusCode::TOO_MANY_REQUESTS
        || normalized.contains("\"1302\"")
        || normalized.contains("rate limit")
        || normalized.contains("too many requests")
        || normalized.contains("限流")
        || normalized.contains("限速")
        || normalized.contains("频率")
        || normalized.contains("速率限制")
        || normalized.contains("并发")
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
    let rate_limited = is_glm_rate_limited(status, body);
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
    emit_progress_payload(window, request_id, stage, message, None, None, None);
}

fn emit_pdf_progress(
    window: &WebviewWindow,
    request_id: &str,
    stage: &str,
    message: &str,
    progress: &PdfProgressState,
    elapsed_ms: Option<u64>,
) {
    let completed_pages = progress.completed_pages();
    let percent = if progress.total_pages == 0 {
        0
    } else {
        completed_pages.saturating_mul(100) / progress.total_pages
    };
    let message = format!(
        "已完成 {}/{} 页（{}%）· {}",
        completed_pages, progress.total_pages, percent, message
    );
    emit_progress_payload(
        window,
        request_id,
        stage,
        &message,
        Some(completed_pages),
        Some(progress.total_pages),
        elapsed_ms,
    );
}

fn emit_ocr_progress(
    window: &WebviewWindow,
    request_id: &str,
    stage: &str,
    message: &str,
    progress: Option<&PdfProgressState>,
    elapsed_ms: Option<u64>,
) {
    if let Some(progress) = progress {
        emit_pdf_progress(window, request_id, stage, message, progress, elapsed_ms);
    } else {
        emit_progress_payload(window, request_id, stage, message, None, None, elapsed_ms);
    }
}

fn emit_progress_payload(
    window: &WebviewWindow,
    request_id: &str,
    stage: &str,
    message: &str,
    completed_pages: Option<u32>,
    total_pages: Option<u32>,
    elapsed_ms: Option<u64>,
) {
    let _ = window.emit(
        DOCUMENT_READ_PROGRESS_EVENT,
        DocumentReadProgressPayload {
            request_id: request_id.to_string(),
            stage: stage.to_string(),
            message: message.to_string(),
            completed_pages,
            total_pages,
            elapsed_ms,
        },
    );
}

#[tauri::command]
pub async fn get_pdf_page_count(
    authorized_roots: State<'_, AuthorizedCaseRoots>,
    path: String,
) -> Result<u32, String> {
    let resolved = resolve_authorized_path(
        &authorized_roots,
        Path::new(&path),
        AuthorizedPathAccess::Read,
    )?;
    let file_path = resolved.as_path();
    let ext = extension(file_path);
    if ext != "pdf" {
        return Ok(1);
    }

    tauri::async_runtime::spawn_blocking(move || get_oxidize_pdf_page_count(&resolved))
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
    use std::collections::BTreeSet;
    use tempfile::tempdir;

    #[test]
    fn pdf_read_diagnostics_serialize_with_stable_camel_case_fields() {
        let diagnostics = PdfReadDiagnostics {
            requested_pages: 809,
            checkpoint_hit_pages: 809,
            native_pages_extracted: 0,
            ocr_batch_tasks: 0,
            ocr_pages_persisted: 0,
            multi_page_boundary_complete_batches: 0,
            multi_page_boundary_incomplete_batches: 0,
            single_page_retry_attempts: 0,
            single_page_retry_successes: 0,
            elapsed_ms: 1234,
        };

        let value = serde_json::to_value(diagnostics).expect("diagnostics should serialize");
        assert_eq!(value["requestedPages"], 809);
        assert_eq!(value["checkpointHitPages"], 809);
        assert_eq!(value["ocrBatchTasks"], 0);
        assert_eq!(value["singlePageRetryAttempts"], 0);
        assert_eq!(value["elapsedMs"], 1234);
    }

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
    fn glm_rate_limit_is_detected_from_the_upstream_business_code_and_wording() {
        // 智谱实际返回：HTTP 200 + 业务错误码 1302。
        let body =
            r#"{"error":{"code":"1302","message":"您的账户已达到速率限制，请您控制请求频率"}}"#;
        assert!(is_glm_rate_limited(reqwest::StatusCode::OK, body));
        assert!(is_glm_rate_limited(
            reqwest::StatusCode::TOO_MANY_REQUESTS,
            ""
        ));
        assert!(is_glm_rate_limited(
            reqwest::StatusCode::OK,
            "concurrency 并发超限"
        ));
        // 普通失败不得被误判为限流，否则会白白退避重试三次。
        assert!(!is_glm_rate_limited(
            reqwest::StatusCode::BAD_REQUEST,
            "invalid file"
        ));
    }

    #[test]
    fn glm_concurrency_stays_within_the_upstream_limit() {
        // 智谱 GLM-OCR 的并发上限为 2；超过会稳定触发 1302。
        assert!(
            OCR_BATCH_CONCURRENCY <= GLM_OCR_MAX_CONCURRENCY,
            "GLM-OCR 并发上限为 {}，当前 {}",
            GLM_OCR_MAX_CONCURRENCY,
            OCR_BATCH_CONCURRENCY,
        );
        assert_eq!(GLM_OCR_PERMITS.available_permits(), GLM_OCR_MAX_CONCURRENCY);
        assert!(GLM_MIN_REQUEST_INTERVAL_MS >= 200);
    }

    #[test]
    fn pdf_command_best_effort_contract_is_explicit() {
        assert!(!FULL_DOCUMENT_BEST_EFFORT);
        assert!(PAGE_RANGE_BEST_EFFORT);
        assert!(PdfPageReadCompleteness::BestEffort.best_effort());
        assert!(!PdfPageReadCompleteness::Required.best_effort());
    }

    #[test]
    fn recovered_required_pages_do_not_leak_deferred_unattributed_text() {
        let deferred = vec![
            (
                vec![2, 3, 4],
                vec!["边界诊断".to_string(), "无法归属正文".to_string()],
            ),
            (vec![8], vec!["其他批次".to_string()]),
        ];
        let mut warnings = Vec::new();

        extend_unresolved_boundary_warnings(&mut warnings, deferred, &[4]);

        assert_eq!(warnings, vec!["边界诊断", "无法归属正文"]);

        let mut fully_recovered_warnings = Vec::new();
        extend_unresolved_boundary_warnings(
            &mut fully_recovered_warnings,
            vec![(vec![2, 3, 4], vec!["不应泄漏".to_string()])],
            &[],
        );
        assert!(fully_recovered_warnings.is_empty());
    }

    #[tokio::test]
    async fn glm_global_permits_cap_four_concurrent_requests_at_two() {
        async fn simulated_request(
            permits: &Semaphore,
            cancel_state: &DocumentCancelState,
            current: &std::sync::atomic::AtomicUsize,
            peak: &std::sync::atomic::AtomicUsize,
            request_id: &str,
        ) {
            let _permit = acquire_glm_ocr_permit(permits, cancel_state, request_id)
                .await
                .expect("permit should be acquired");
            let in_flight = current.fetch_add(1, Ordering::AcqRel) + 1;
            peak.fetch_max(in_flight, Ordering::AcqRel);
            tokio::time::sleep(Duration::from_millis(20)).await;
            current.fetch_sub(1, Ordering::AcqRel);
        }

        let permits = Semaphore::new(2);
        let cancel_state = DocumentCancelState::default();
        let current = std::sync::atomic::AtomicUsize::new(0);
        let peak = std::sync::atomic::AtomicUsize::new(0);
        tokio::join!(
            simulated_request(&permits, &cancel_state, &current, &peak, "permit-1"),
            simulated_request(&permits, &cancel_state, &current, &peak, "permit-2"),
            simulated_request(&permits, &cancel_state, &current, &peak, "permit-3"),
            simulated_request(&permits, &cancel_state, &current, &peak, "permit-4"),
        );

        assert_eq!(peak.load(Ordering::Acquire), 2);
        assert_eq!(permits.available_permits(), 2);
    }

    #[tokio::test]
    async fn waiting_for_glm_permit_exits_after_cancellation() {
        let permits = Semaphore::new(1);
        let held = permits.acquire().await.expect("first permit");
        let cancel_state = DocumentCancelState::default();
        cancel_state.cancel("permit-cancelled");

        let result = tokio::time::timeout(
            Duration::from_millis(500),
            acquire_glm_ocr_permit(&permits, &cancel_state, "permit-cancelled"),
        )
        .await
        .expect("cancelled waiter should exit promptly");
        assert_eq!(
            result.expect_err("request should abort").kind,
            OcrFailureKind::Aborted
        );
        drop(held);
    }

    #[tokio::test]
    async fn glm_permit_is_returned_after_error_paths() {
        async fn fail_after_acquire(
            permits: &Semaphore,
            cancel_state: &DocumentCancelState,
        ) -> Result<(), OcrFailure> {
            let _permit = acquire_glm_ocr_permit(permits, cancel_state, "permit-error").await?;
            Err(OcrFailure::new(
                OcrFailureKind::Transient,
                "UPSTREAM_FAILURE: simulated",
            ))
        }

        let permits = Semaphore::new(2);
        let cancel_state = DocumentCancelState::default();
        for _ in 0..8 {
            assert!(fail_after_acquire(&permits, &cancel_state).await.is_err());
            assert_eq!(permits.available_permits(), 2);
        }
    }

    #[test]
    fn deferring_glm_requests_only_pushes_the_window_further_out() {
        defer_glm_requests(Duration::from_millis(50));
        let first = *GLM_NEXT_REQUEST_AT.lock().expect("throttle lock");
        // 更短的退避不得把已推迟的窗口提前，否则并发批次会提早再次冲上去。
        defer_glm_requests(Duration::from_millis(1));
        let second = *GLM_NEXT_REQUEST_AT.lock().expect("throttle lock");
        assert_eq!(first, second);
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
        let route = PdfOcrRouteState::default();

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
                let (checkpoint_path, mut checkpoint) =
                    load_pdf_checkpoint(Some(&case_path), &source_path, 2, &[])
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

        let (_, checkpoint) = load_pdf_checkpoint(Some(directory.path()), &source_path, 2, &[])
            .expect("final checkpoint should load");
        assert_eq!(checkpoint.pages.len(), 2);
        assert!(checkpoint.pages.contains_key(&1));
        assert!(checkpoint.pages.contains_key(&2));
    }

    #[test]
    fn prefer_ocr_keeps_native_pages_until_each_page_is_replaced() {
        let mut pages = BTreeMap::from([
            (
                1,
                PdfPageCheckpoint {
                    text: "原生第一页".to_string(),
                    source: PdfPageTextSource::Native,
                    ocr_backend: None,
                },
            ),
            (
                2,
                PdfPageCheckpoint {
                    text: "原生第二页".to_string(),
                    source: PdfPageTextSource::Native,
                    ocr_backend: None,
                },
            ),
        ]);

        assert!(!checkpoint_page_satisfies(&pages, 1, true));
        pages.insert(
            1,
            PdfPageCheckpoint {
                text: "OCR 第一页".to_string(),
                source: PdfPageTextSource::Ocr,
                ocr_backend: Some("glm:glm-ocr".to_string()),
            },
        );

        assert!(checkpoint_page_satisfies(&pages, 1, true));
        assert_eq!(
            pages.get(&2).map(|page| page.text.as_str()),
            Some("原生第二页")
        );
        assert_eq!(
            pages.get(&2).map(|page| &page.source),
            Some(&PdfPageTextSource::Native)
        );
    }

    #[test]
    fn prefer_ocr_partial_checkpoint_save_preserves_failed_native_range_on_disk() {
        let directory = tempdir().expect("temporary directory");
        let source_path = directory.path().join("source.pdf");
        fs::write(&source_path, b"checkpoint source").expect("source should be written");
        let (checkpoint_path, mut checkpoint) =
            load_pdf_checkpoint(Some(directory.path()), &source_path, 2, &[])
                .expect("checkpoint should load");
        for page_number in [1_u32, 2_u32] {
            checkpoint.pages.insert(
                page_number,
                PdfPageCheckpoint {
                    text: format!("原生第 {} 页", page_number),
                    source: PdfPageTextSource::Native,
                    ocr_backend: None,
                },
            );
        }
        save_pdf_checkpoint(checkpoint_path.as_deref(), &checkpoint)
            .expect("native checkpoint should save");

        checkpoint.pages.insert(
            1,
            PdfPageCheckpoint {
                text: "OCR 第一页".to_string(),
                source: PdfPageTextSource::Ocr,
                ocr_backend: Some("glm:glm-ocr".to_string()),
            },
        );
        save_pdf_checkpoint(checkpoint_path.as_deref(), &checkpoint)
            .expect("partial OCR checkpoint should save");

        let (_, reloaded) = load_pdf_checkpoint(
            Some(directory.path()),
            &source_path,
            2,
            &["glm:glm-ocr".to_string()],
        )
        .expect("partial checkpoint should reload");
        assert_eq!(
            reloaded.pages.get(&1).map(|page| &page.source),
            Some(&PdfPageTextSource::Ocr)
        );
        assert_eq!(
            reloaded.pages.get(&2).map(|page| page.text.as_str()),
            Some("原生第 2 页")
        );
        assert_eq!(
            reloaded.pages.get(&2).map(|page| &page.source),
            Some(&PdfPageTextSource::Native)
        );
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
            unattributed_text: None,
        };

        assert_eq!(output.backend_for_page(1), "baidu:accurate_basic");
        assert_eq!(
            output.backend_for_page(2),
            "baidu:accurate_basic+document_parse"
        );
    }

    #[test]
    fn skipped_oversized_page_returns_partial_text_warning_and_incomplete_result() {
        let pages = BTreeMap::from([
            (
                1,
                PdfPageCheckpoint {
                    text: "第一页正文".to_string(),
                    source: PdfPageTextSource::Ocr,
                    ocr_backend: Some("baidu:accurate_basic".to_string()),
                },
            ),
            (
                3,
                PdfPageCheckpoint {
                    text: "第三页正文".to_string(),
                    source: PdfPageTextSource::Ocr,
                    ocr_backend: Some("baidu:accurate_basic".to_string()),
                },
            ),
        ]);
        let warning = "PDF 第 2 页：生成的 OCR 输入超过大小上限，已跳过".to_string();

        let result =
            build_pdf_read_result(1, 3, &pages, &[2], vec![1], vec![warning.clone()], None);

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

    #[tokio::test(start_paused = true)]
    async fn buffered_ocr_batches_scale_with_the_configured_concurrency() {
        // 断言跟随 OCR_BATCH_CONCURRENCY，而不是写死倍数：并发上限由上游
        // 限流策略决定（现为 2），调整它不应该让这条测试失效。
        const TASKS: u64 = 6;
        const TASK_MS: u64 = 40;
        async fn elapsed(concurrency: usize) -> Duration {
            let started = Instant::now();
            buffer_unordered_tasks(0..TASKS, concurrency, |_| async {
                tokio::time::sleep(Duration::from_millis(TASK_MS)).await;
            })
            .collect::<Vec<_>>()
            .await;
            started.elapsed()
        }

        let serial = elapsed(1).await;
        let concurrent = elapsed(OCR_BATCH_CONCURRENCY).await;
        let expected_batches = TASKS.div_ceil(OCR_BATCH_CONCURRENCY as u64);
        eprintln!(
            "PERF-2 fixture: serial={}ms, concurrency-{}={}ms, speedup={:.1}x",
            serial.as_millis(),
            OCR_BATCH_CONCURRENCY,
            concurrent.as_millis(),
            serial.as_secs_f64() / concurrent.as_secs_f64(),
        );
        assert_eq!(serial, Duration::from_millis(TASKS * TASK_MS));
        assert_eq!(
            concurrent,
            Duration::from_millis(expected_batches * TASK_MS)
        );
    }

    #[tokio::test(start_paused = true)]
    async fn buffered_concurrency_one_preserves_serial_result_order() {
        let output = buffer_unordered_tasks(1_u32..=4, 1, |value| async move {
            tokio::time::sleep(Duration::from_millis(5)).await;
            value
        })
        .collect::<Vec<_>>()
        .await;
        assert_eq!(output, vec![1, 2, 3, 4]);
    }

    #[tokio::test(start_paused = true)]
    async fn buffered_cancellation_keeps_completed_pages_at_single_collection_point() {
        let cancelled = Arc::new(tokio::sync::Notify::new());
        let cancel_signal = Arc::clone(&cancelled);
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(30)).await;
            cancel_signal.notify_waiters();
        });

        let results = buffer_unordered_tasks(
            [(1_u32, 10_u64), (2, 20), (3, 100)],
            OCR_BATCH_CONCURRENCY,
            |(page, delay_ms)| {
                let cancelled = Arc::clone(&cancelled);
                async move {
                    tokio::select! {
                        _ = tokio::time::sleep(Duration::from_millis(delay_ms)) => Ok(page),
                        _ = cancelled.notified() => Err("ABORTED: aborted"),
                    }
                }
            },
        );
        futures::pin_mut!(results);
        let mut checkpoint_pages = BTreeSet::new();
        let mut aborted = 0;
        while let Some(result) = results.next().await {
            match result {
                Ok(page) => {
                    checkpoint_pages.insert(page);
                }
                Err(_) => aborted += 1,
            }
        }

        assert_eq!(checkpoint_pages, BTreeSet::from([1, 2]));
        assert_eq!(aborted, 1);
    }

    #[tokio::test(start_paused = true)]
    async fn long_stage_heartbeat_emits_every_five_seconds() {
        let elapsed_values = Arc::new(Mutex::new(Vec::new()));
        let captured = Arc::clone(&elapsed_values);
        await_with_progress_heartbeat(
            async {
                tokio::time::sleep(Duration::from_secs(16)).await;
            },
            move |elapsed_ms| {
                captured.lock().expect("heartbeat values").push(elapsed_ms);
            },
        )
        .await;

        assert_eq!(
            *elapsed_values.lock().expect("heartbeat values"),
            vec![5_000, 10_000, 15_000],
        );
    }

    #[test]
    fn pdf_progress_completed_pages_never_decrease() {
        let progress = PdfProgressState::new(2, 10);
        progress.set_completed_pages(7);
        progress.set_completed_pages(4);
        assert_eq!(progress.completed_pages(), 7);
        progress.set_completed_pages(20);
        assert_eq!(progress.completed_pages(), 10);
    }

    #[test]
    fn fallback_request_ids_are_unique_without_frontend_value() {
        let first = fallback_request_id("document-read");
        let second = fallback_request_id("document-read");
        assert_ne!(first, second);
        assert!(first.starts_with("document-read-"));
    }

    #[tokio::test]
    async fn successful_batch_pages_are_persisted_before_missing_page_recovery() {
        let directory = tempdir().expect("temporary directory");
        let source_path = directory.path().join("source.pdf");
        fs::write(&source_path, b"checkpoint source").expect("source should be written");
        let (checkpoint_path, mut checkpoint) =
            load_pdf_checkpoint(Some(directory.path()), &source_path, 3, &[])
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
