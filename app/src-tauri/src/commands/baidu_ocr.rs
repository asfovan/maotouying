use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::STANDARD, Engine as _};
use regex::Regex;
use reqwest::{Client, StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::commands::errors::summarize_http_body;
use crate::commands::pdf_processing::parse_ocr_batch_markdown;

const BAIDU_TOKEN_URL: &str = "https://aip.baidubce.com/oauth/2.0/token";
const BAIDU_DOCUMENT_PARSE_SUBMIT_URL: &str =
    "https://aip.baidubce.com/rest/2.0/brain/online/v2/parser/task";
const BAIDU_DOCUMENT_PARSE_QUERY_URL: &str =
    "https://aip.baidubce.com/rest/2.0/brain/online/v2/parser/task/query";
const BAIDU_ACCURATE_BASIC_URL: &str = "https://aip.baidubce.com/rest/2.0/ocr/v1/accurate_basic";
const BAIDU_OFFICE_DOCUMENT_URL: &str =
    "https://aip.baidubce.com/rest/2.0/ocr/v1/doc_analysis_office";
const BAIDU_CONNECT_TIMEOUT_SECONDS: u64 = 20;
const BAIDU_REQUEST_TIMEOUT_SECONDS: u64 = 180;
const BAIDU_DOCUMENT_POLL_BASE_BUDGET_SECONDS: u64 = 600;
const BAIDU_DOCUMENT_POLL_PER_EXTRA_PAGE_SECONDS: u64 = 20;
const BAIDU_DOCUMENT_POLL_MAX_BUDGET_SECONDS: u64 = 1200;
const BAIDU_DOCUMENT_POLL_INTERVAL_SECONDS: u64 = 5;
const BAIDU_DOCUMENT_RESULT_RETRY_DELAYS_SECONDS: [u64; 2] = [1, 2];
const BAIDU_SYNC_MIN_INTERVAL_MS: u64 = 500;
// 百度 accurate_basic 的图片参数经 base64 后上限约 4 MB，原始字节保守限制为 3 MB。
pub(crate) const BAIDU_ACCURATE_BASIC_RAW_MAX_BYTES: usize = 3 * 1024 * 1024;
// 百度 office_document 的文件参数允许约 10 MB base64 数据，原始字节保守限制为 7 MB。
pub(crate) const BAIDU_OFFICE_DOCUMENT_RAW_MAX_BYTES: usize = 7 * 1024 * 1024;
pub(crate) const BAIDU_DOCUMENT_RAW_MAX_BYTES: usize = 20 * 1024 * 1024;

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BaiduOcrMode {
    DocumentParse,
    AccurateBasic,
    OfficeDocument,
}

impl BaiduOcrMode {
    pub fn backend_id(self) -> &'static str {
        match self {
            Self::DocumentParse => "baidu:document_parse",
            Self::AccurateBasic => "baidu:accurate_basic",
            Self::OfficeDocument => "baidu:office_document",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::DocumentParse => "百度文档解析",
            Self::AccurateBasic => "百度通用文字识别（高精度版）",
            Self::OfficeDocument => "百度办公文档识别",
        }
    }

    pub fn compatibility_backend_id(self) -> Option<&'static str> {
        match self {
            Self::DocumentParse => None,
            Self::AccurateBasic => Some("baidu:accurate_basic+document_parse"),
            Self::OfficeDocument => Some("baidu:office_document+document_parse"),
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
pub struct BaiduOcrConfig {
    pub api_key: String,
    pub secret_key: String,
    pub mode: BaiduOcrMode,
}

impl std::fmt::Debug for BaiduOcrConfig {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("BaiduOcrConfig")
            .field("api_key", &"***")
            .field("secret_key", &"***")
            .field("mode", &self.mode)
            .finish()
    }
}

#[derive(Debug, Clone)]
pub struct BaiduOcrOutput {
    pub pages: BTreeMap<u32, String>,
    pub backend: String,
    pub page_backends: BTreeMap<u32, String>,
}

impl BaiduOcrOutput {
    pub fn markdown(&self) -> String {
        self.pages
            .iter()
            .map(|(page_number, text)| format!("## 第 {} 页\n\n{}", page_number, text.trim()))
            .collect::<Vec<_>>()
            .join("\n\n")
    }
}

#[derive(Debug, Clone)]
pub struct BaiduOcrError {
    pub message: String,
    retry_page_by_page: bool,
}

impl BaiduOcrError {
    fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            retry_page_by_page: false,
        }
    }

    fn page_mapping(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            retry_page_by_page: true,
        }
    }

    fn aborted() -> Self {
        Self::new("ABORTED: aborted")
    }

    pub fn should_retry_page_by_page(&self) -> bool {
        self.retry_page_by_page
    }
}

impl std::fmt::Display for BaiduOcrError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

struct CachedAccessToken {
    token: String,
    expires_at: Instant,
}

#[derive(Default)]
struct BaiduOcrRuntime {
    tokens: Mutex<HashMap<String, CachedAccessToken>>,
    next_sync_request_at: Mutex<Option<Instant>>,
}

static BAIDU_OCR_RUNTIME: OnceLock<BaiduOcrRuntime> = OnceLock::new();
static BAIDU_HTTP_CLIENT: OnceLock<Result<Client, String>> = OnceLock::new();
static BAIDU_PAGE_MARKER_REGEX: OnceLock<Regex> = OnceLock::new();

fn runtime() -> &'static BaiduOcrRuntime {
    BAIDU_OCR_RUNTIME.get_or_init(BaiduOcrRuntime::default)
}

fn http_client() -> Result<&'static Client, BaiduOcrError> {
    BAIDU_HTTP_CLIENT
        .get_or_init(|| {
            Client::builder()
                .connect_timeout(Duration::from_secs(BAIDU_CONNECT_TIMEOUT_SECONDS))
                .timeout(Duration::from_secs(BAIDU_REQUEST_TIMEOUT_SECONDS))
                .build()
                .map_err(|error| error.to_string())
        })
        .as_ref()
        .map_err(|error| {
            BaiduOcrError::new(format!(
                "UPSTREAM_FAILURE: 创建百度 OCR HTTP 客户端失败：{}",
                error
            ))
        })
}

fn credential_cache_key(config: &BaiduOcrConfig) -> String {
    let mut hasher = Sha256::new();
    hasher.update(config.api_key.as_bytes());
    hasher.update([0]);
    hasher.update(config.secret_key.as_bytes());
    format!("{:x}", hasher.finalize())
}

fn ensure_not_cancelled(is_cancelled: &(dyn Fn() -> bool + Sync)) -> Result<(), BaiduOcrError> {
    if is_cancelled() {
        return Err(BaiduOcrError::aborted());
    }
    Ok(())
}

async fn wait_until_cancelled(is_cancelled: &(dyn Fn() -> bool + Sync)) {
    loop {
        if is_cancelled() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

async fn sleep_with_cancel(
    duration: Duration,
    is_cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<(), BaiduOcrError> {
    tokio::select! {
        _ = tokio::time::sleep(duration) => Ok(()),
        _ = wait_until_cancelled(is_cancelled) => Err(BaiduOcrError::aborted()),
    }
}

async fn throttle_sync_requests(
    is_cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<(), BaiduOcrError> {
    loop {
        ensure_not_cancelled(is_cancelled)?;
        let delay = {
            let mut next = runtime()
                .next_sync_request_at
                .lock()
                .map_err(|_| BaiduOcrError::new("UPSTREAM_FAILURE: 百度 OCR 限速状态锁已损坏"))?;
            let now = Instant::now();
            match *next {
                Some(target) if target > now => Some(target.duration_since(now)),
                _ => {
                    *next = Some(now + Duration::from_millis(BAIDU_SYNC_MIN_INTERVAL_MS));
                    None
                }
            }
        };
        match delay {
            Some(duration) => sleep_with_cancel(duration, is_cancelled).await?,
            None => return Ok(()),
        }
    }
}

#[derive(Debug, Deserialize)]
struct AccessTokenResponse {
    access_token: Option<String>,
    expires_in: Option<u64>,
    error: Option<String>,
    error_description: Option<String>,
}

fn invalidate_access_token(config: &BaiduOcrConfig) {
    if let Ok(mut tokens) = runtime().tokens.lock() {
        tokens.remove(&credential_cache_key(config));
    }
}

async fn access_token(
    config: &BaiduOcrConfig,
    force_refresh: bool,
    is_cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<String, BaiduOcrError> {
    ensure_not_cancelled(is_cancelled)?;
    let cache_key = credential_cache_key(config);
    if force_refresh {
        invalidate_access_token(config);
    } else if let Ok(tokens) = runtime().tokens.lock() {
        if let Some(cached) = tokens.get(&cache_key) {
            if cached.expires_at > Instant::now() + Duration::from_secs(60) {
                return Ok(cached.token.clone());
            }
        }
    }

    let request = http_client()?
        .post(BAIDU_TOKEN_URL)
        .query(&[
            ("grant_type", "client_credentials"),
            ("client_id", config.api_key.as_str()),
            ("client_secret", config.secret_key.as_str()),
        ])
        .send();
    let response = tokio::select! {
        response = request => response.map_err(|error| humanize_request_error("百度 OCR 鉴权", error))?,
        _ = wait_until_cancelled(is_cancelled) => return Err(BaiduOcrError::aborted()),
    };
    let status = response.status();
    let body = tokio::select! {
        body = response.text() => body.map_err(|error| humanize_request_error("读取百度 OCR 鉴权响应", error))?,
        _ = wait_until_cancelled(is_cancelled) => return Err(BaiduOcrError::aborted()),
    };
    if !status.is_success() {
        return Err(http_status_error("百度 OCR 鉴权", status, &body));
    }
    let payload: AccessTokenResponse = serde_json::from_str(&body).map_err(|error| {
        BaiduOcrError::new(format!(
            "UPSTREAM_FAILURE: 解析百度 OCR 鉴权响应失败：{}",
            error
        ))
    })?;
    let token = payload
        .access_token
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| {
            BaiduOcrError::new(format!(
                "UPSTREAM_FAILURE: 百度 OCR 鉴权失败：{}",
                payload
                    .error_description
                    .or(payload.error)
                    .unwrap_or_else(|| "未返回 Access Token".to_string())
            ))
        })?;
    let expires_in = payload.expires_in.unwrap_or(2_592_000);
    let cache_seconds = expires_in.saturating_sub(24 * 60 * 60).max(60);
    runtime()
        .tokens
        .lock()
        .map_err(|_| BaiduOcrError::new("UPSTREAM_FAILURE: 百度 OCR Token 状态锁已损坏"))?
        .insert(
            cache_key,
            CachedAccessToken {
                token: token.clone(),
                expires_at: Instant::now() + Duration::from_secs(cache_seconds),
            },
        );
    Ok(token)
}

fn baidu_error_code(payload: &Value) -> Option<i64> {
    payload
        .get("error_code")
        .and_then(Value::as_i64)
        .filter(|code| *code != 0)
}

fn baidu_error_message(payload: &Value) -> String {
    payload
        .get("error_msg")
        .and_then(Value::as_str)
        .unwrap_or("百度 OCR 未返回错误详情")
        .to_string()
}

fn is_retryable_baidu_code(code: i64) -> bool {
    matches!(code, 1 | 2 | 4 | 18 | 216401 | 216402 | 216630)
}

async fn post_baidu_form(
    service_name: &str,
    url: &str,
    config: &BaiduOcrConfig,
    form: &[(String, String)],
    throttle: bool,
    is_cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<Value, BaiduOcrError> {
    let mut force_refresh = false;
    let mut token_refreshes = 0;
    let mut qps_retries = 0;
    loop {
        ensure_not_cancelled(is_cancelled)?;
        let token = access_token(config, force_refresh, is_cancelled).await?;
        force_refresh = false;
        if throttle {
            throttle_sync_requests(is_cancelled).await?;
        }
        let request = http_client()?
            .post(url)
            .query(&[("access_token", token.as_str())])
            .form(form)
            .send();
        let response = tokio::select! {
            response = request => response.map_err(|error| humanize_request_error(service_name, error))?,
            _ = wait_until_cancelled(is_cancelled) => return Err(BaiduOcrError::aborted()),
        };
        let status = response.status();
        let body = tokio::select! {
            body = response.text() => body.map_err(|error| humanize_request_error("读取百度 OCR 响应", error))?,
            _ = wait_until_cancelled(is_cancelled) => return Err(BaiduOcrError::aborted()),
        };
        if !status.is_success() {
            if (status == StatusCode::REQUEST_TIMEOUT
                || status == StatusCode::TOO_MANY_REQUESTS
                || status.is_server_error())
                && qps_retries < 2
            {
                let delay = Duration::from_secs(1_u64 << qps_retries);
                qps_retries += 1;
                sleep_with_cancel(delay, is_cancelled).await?;
                continue;
            }
            return Err(http_status_error(service_name, status, &body));
        }
        let payload: Value = serde_json::from_str(&body).map_err(|error| {
            BaiduOcrError::new(format!(
                "UPSTREAM_FAILURE: 解析{}响应失败：{}",
                service_name, error
            ))
        })?;
        let Some(code) = baidu_error_code(&payload) else {
            return Ok(payload);
        };
        if matches!(code, 110 | 111) && token_refreshes == 0 {
            token_refreshes += 1;
            force_refresh = true;
            continue;
        }
        if is_retryable_baidu_code(code) && qps_retries < 2 {
            let delay = Duration::from_secs(1_u64 << qps_retries);
            qps_retries += 1;
            sleep_with_cancel(delay, is_cancelled).await?;
            continue;
        }
        return Err(BaiduOcrError::new(format!(
            "UPSTREAM_FAILURE: {}失败（百度错误码 {}）：{}",
            service_name,
            code,
            baidu_error_message(&payload)
        )));
    }
}

fn humanize_request_error(service_name: &str, error: reqwest::Error) -> BaiduOcrError {
    if error.is_timeout() {
        return BaiduOcrError::new(format!(
            "UPSTREAM_FAILURE: {}请求超时（{} 秒）",
            service_name, BAIDU_REQUEST_TIMEOUT_SECONDS
        ));
    }
    if error.is_connect() {
        return BaiduOcrError::new(format!("UPSTREAM_FAILURE: 无法连接到{}", service_name));
    }
    // reqwest 的错误文本可能包含带 access_token / client_secret 的完整 URL，不能透出。
    BaiduOcrError::new(format!("UPSTREAM_FAILURE: {}请求失败", service_name))
}

fn http_status_error(service_name: &str, status: StatusCode, body: &str) -> BaiduOcrError {
    BaiduOcrError::new(format!(
        "UPSTREAM_FAILURE: {}请求失败（HTTP {}）：{}",
        service_name,
        status.as_u16(),
        summarize_http_body(body)
    ))
}

fn normalize_text(text: &str) -> String {
    let marker = BAIDU_PAGE_MARKER_REGEX.get_or_init(|| {
        Regex::new(r"(?i)MAOTOUYING[\s_-]*PAGE[\s_-]*[A-Z0-9_-]+")
            .expect("static Baidu OCR page marker regex")
    });
    text.lines()
        .map(|line| marker.replace_all(line, "").trim().to_string())
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string()
}

fn map_pages(
    pages: Vec<(u32, String)>,
    expected_pages: Option<&[u32]>,
) -> Result<BTreeMap<u32, String>, BaiduOcrError> {
    let mut normalized = pages
        .into_iter()
        .map(|(number, text)| (number, normalize_text(&text)))
        .collect::<Vec<_>>();
    normalized.sort_by_key(|(number, _)| *number);
    if let Some(expected) = expected_pages {
        if expected.len() == 1 {
            let text = normalized
                .into_iter()
                .map(|(_, text)| text)
                .filter(|text| !text.is_empty())
                .collect::<Vec<_>>()
                .join("\n\n");
            return Ok(if text.is_empty() {
                BTreeMap::new()
            } else {
                BTreeMap::from([(expected[0], text)])
            });
        }
        if normalized.len() != expected.len() {
            return Err(BaiduOcrError::page_mapping(format!(
                "UPSTREAM_FAILURE: 百度文档解析返回 {} 个页面条目，预期 {} 个，已拒绝按位置错配页码",
                normalized.len(),
                expected.len()
            )));
        }
        return Ok(expected
            .iter()
            .copied()
            .zip(normalized.into_iter().map(|(_, text)| text))
            .filter(|(_, text)| !text.is_empty())
            .collect());
    }
    let zero_based = normalized
        .first()
        .map(|(number, _)| *number == 0)
        .unwrap_or(false);
    Ok(normalized
        .into_iter()
        .map(|(number, text)| (if zero_based { number + 1 } else { number }, text))
        .filter(|(_, text)| !text.is_empty())
        .collect())
}

fn document_poll_budget_seconds(expected_pages: Option<&[u32]>) -> u64 {
    let extra_pages = expected_pages
        .map(|pages| pages.len().saturating_sub(1) as u64)
        .unwrap_or(0);
    (BAIDU_DOCUMENT_POLL_BASE_BUDGET_SECONDS
        + extra_pages * BAIDU_DOCUMENT_POLL_PER_EXTRA_PAGE_SECONDS)
        .min(BAIDU_DOCUMENT_POLL_MAX_BUDGET_SECONDS)
}

fn sync_raw_max_bytes(mode: BaiduOcrMode) -> usize {
    match mode {
        BaiduOcrMode::AccurateBasic => BAIDU_ACCURATE_BASIC_RAW_MAX_BYTES,
        BaiduOcrMode::OfficeDocument => BAIDU_OFFICE_DOCUMENT_RAW_MAX_BYTES,
        BaiduOcrMode::DocumentParse => BAIDU_DOCUMENT_RAW_MAX_BYTES,
    }
}

fn should_use_document_parse_compatibility_route(
    mode: BaiduOcrMode,
    mime_type: &str,
    byte_len: usize,
) -> bool {
    mode != BaiduOcrMode::DocumentParse
        && (sync_file_field(mime_type).is_none() || byte_len > sync_raw_max_bytes(mode))
}

fn document_markdown_pages(
    markdown: &str,
    expected_pages: Option<&[u32]>,
) -> Result<BTreeMap<u32, String>, BaiduOcrError> {
    let Some(expected_pages) = expected_pages else {
        let text = normalize_text(markdown);
        return Ok(if text.is_empty() {
            BTreeMap::new()
        } else {
            BTreeMap::from([(1, text)])
        });
    };

    let pages = parse_ocr_batch_markdown(markdown, expected_pages);
    if !pages.is_empty() {
        return Ok(pages);
    }
    if expected_pages.len() <= 1 {
        return Ok(BTreeMap::new());
    }

    let text = normalize_text(markdown);
    if text.is_empty() {
        return Ok(BTreeMap::new());
    }
    Err(BaiduOcrError::page_mapping(format!(
        "UPSTREAM_FAILURE: 百度文档解析已返回完整 Markdown，但无法恢复 {} 页的稳定页边界",
        expected_pages.len()
    )))
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
struct DocumentParseDiagnostics {
    page_count: usize,
    page_text_count: usize,
    layout_text_count: usize,
    table_markdown_count: usize,
}

impl DocumentParseDiagnostics {
    fn summary(&self) -> String {
        format!(
            "页数 {}，page.text {}，layout.text {}，table.markdown {}",
            self.page_count,
            self.page_text_count,
            self.layout_text_count,
            self.table_markdown_count
        )
    }
}

fn document_parse_page_number(value: &Value) -> Option<u32> {
    ["page_num", "page_no", "page_id", "page"]
        .into_iter()
        .find_map(|key| value.get(key).and_then(Value::as_u64))
        .and_then(|number| u32::try_from(number).ok())
}

fn non_empty_field(value: &Value, field: &str) -> Option<String> {
    value
        .get(field)
        .and_then(Value::as_str)
        .map(normalize_text)
        .filter(|text| !text.is_empty())
}

fn grouped_document_parse_texts(
    items: Option<&Vec<Value>>,
    field: &str,
    default_page: Option<u32>,
) -> (BTreeMap<u32, Vec<String>>, usize) {
    let mut grouped = BTreeMap::<u32, Vec<String>>::new();
    let mut count = 0;
    for item in items.into_iter().flatten() {
        let Some(text) = non_empty_field(item, field) else {
            continue;
        };
        let Some(page_number) = document_parse_page_number(item).or(default_page) else {
            continue;
        };
        grouped.entry(page_number).or_default().push(text);
        count += 1;
    }
    (grouped, count)
}

fn document_parse_text_pages(payload: &Value) -> (Vec<(u32, String)>, DocumentParseDiagnostics) {
    let root = payload.get("result").unwrap_or(payload);
    let page_values = root
        .get("pages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut page_numbers = page_values
        .iter()
        .enumerate()
        .map(|(index, page)| document_parse_page_number(page).unwrap_or(index as u32))
        .collect::<BTreeSet<_>>();
    let default_page = if page_numbers.len() == 1 {
        page_numbers.first().copied()
    } else {
        None
    };

    let (mut layouts_by_page, top_level_layout_count) = grouped_document_parse_texts(
        root.get("layouts").and_then(Value::as_array),
        "text",
        default_page,
    );
    let (mut tables_by_page, top_level_table_count) = grouped_document_parse_texts(
        root.get("tables").and_then(Value::as_array),
        "markdown",
        default_page,
    );

    let mut direct_by_page = BTreeMap::<u32, String>::new();
    let mut page_text_count = 0;
    let mut nested_layout_count = 0;
    let mut nested_table_count = 0;
    for (index, page) in page_values.iter().enumerate() {
        let page_number = document_parse_page_number(page).unwrap_or(index as u32);
        page_numbers.insert(page_number);
        if let Some(text) = non_empty_field(page, "text") {
            direct_by_page.insert(page_number, text);
            page_text_count += 1;
        }
        let (nested_layouts, layout_count) = grouped_document_parse_texts(
            page.get("layouts").and_then(Value::as_array),
            "text",
            Some(page_number),
        );
        nested_layout_count += layout_count;
        for (number, texts) in nested_layouts {
            layouts_by_page.entry(number).or_default().extend(texts);
        }
        let (nested_tables, table_count) = grouped_document_parse_texts(
            page.get("tables").and_then(Value::as_array),
            "markdown",
            Some(page_number),
        );
        nested_table_count += table_count;
        for (number, texts) in nested_tables {
            tables_by_page.entry(number).or_default().extend(texts);
        }
    }

    page_numbers.extend(layouts_by_page.keys().copied());
    page_numbers.extend(tables_by_page.keys().copied());
    let pages = page_numbers
        .iter()
        .copied()
        .map(|page_number| {
            let text = direct_by_page
                .remove(&page_number)
                .or_else(|| {
                    layouts_by_page
                        .remove(&page_number)
                        .map(|texts| texts.join("\n\n"))
                        .filter(|text| !text.trim().is_empty())
                })
                .or_else(|| {
                    tables_by_page
                        .remove(&page_number)
                        .map(|texts| texts.join("\n\n"))
                        .filter(|text| !text.trim().is_empty())
                })
                .unwrap_or_default();
            (page_number, text)
        })
        .collect::<Vec<_>>();

    (
        pages,
        DocumentParseDiagnostics {
            page_count: page_numbers.len(),
            page_text_count,
            layout_text_count: top_level_layout_count + nested_layout_count,
            table_markdown_count: top_level_table_count + nested_table_count,
        },
    )
}

fn parse_official_baidu_result_url(url: &str) -> Result<Url, BaiduOcrError> {
    let parsed_url = Url::parse(url)
        .map_err(|_| BaiduOcrError::new("UPSTREAM_FAILURE: 百度文档解析结果地址无效"))?;
    let host = parsed_url.host_str().unwrap_or_default();
    if parsed_url.scheme() != "https"
        || !(host == "bcebos.com"
            || host.ends_with(".bcebos.com")
            || host == "baidubce.com"
            || host.ends_with(".baidubce.com"))
    {
        return Err(BaiduOcrError::new(
            "UPSTREAM_FAILURE: 百度文档解析结果地址不在允许的官方域名内",
        ));
    }
    Ok(parsed_url)
}

async fn download_baidu_result_once(
    parsed_url: &Url,
    service_name: &str,
    is_cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<String, BaiduOcrError> {
    ensure_not_cancelled(is_cancelled)?;
    let request = http_client()?.get(parsed_url.clone()).send();
    let response = tokio::select! {
        response = request => response.map_err(|error| humanize_request_error(service_name, error))?,
        _ = wait_until_cancelled(is_cancelled) => return Err(BaiduOcrError::aborted()),
    };
    let status = response.status();
    let body = tokio::select! {
        body = response.text() => body.map_err(|error| humanize_request_error(service_name, error))?,
        _ = wait_until_cancelled(is_cancelled) => return Err(BaiduOcrError::aborted()),
    };
    if !status.is_success() {
        return Err(http_status_error(service_name, status, &body));
    }
    Ok(body)
}

fn should_retry_document_result_error(error: &BaiduOcrError) -> bool {
    let message = error.message.as_str();
    if message.contains("请求超时")
        || message.contains("无法连接")
        || (message.contains("请求失败") && !message.contains("HTTP "))
    {
        return true;
    }
    let Some(http_index) = message.find("HTTP ") else {
        return false;
    };
    let status = message[http_index + 5..]
        .chars()
        .take(3)
        .collect::<String>()
        .parse::<u16>()
        .ok();
    matches!(status, Some(408 | 429 | 500..=599))
}

async fn document_parse(
    config: &BaiduOcrConfig,
    bytes: &[u8],
    file_name: &str,
    expected_pages: Option<&[u32]>,
    is_cancelled: &(dyn Fn() -> bool + Sync),
    on_poll: &(dyn Fn(u32) + Sync),
) -> Result<BaiduOcrOutput, BaiduOcrError> {
    if bytes.len() > BAIDU_DOCUMENT_RAW_MAX_BYTES {
        return Err(BaiduOcrError::new(format!(
            "INPUT_TOO_HEAVY: 百度文档解析输入为 {:.1} MB，超过应用 {:.1} MB 安全上限",
            bytes.len() as f64 / 1_048_576.0,
            BAIDU_DOCUMENT_RAW_MAX_BYTES as f64 / 1_048_576.0
        )));
    }
    let form = vec![
        ("file_data".to_string(), STANDARD.encode(bytes)),
        ("file_name".to_string(), file_name.to_string()),
        ("html_table_format".to_string(), "true".to_string()),
    ];
    let submit = post_baidu_form(
        "百度文档解析提交",
        BAIDU_DOCUMENT_PARSE_SUBMIT_URL,
        config,
        &form,
        true,
        is_cancelled,
    )
    .await?;
    let task_id = submit
        .pointer("/result/task_id")
        .or_else(|| submit.get("task_id"))
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| BaiduOcrError::new("UPSTREAM_FAILURE: 百度文档解析未返回 task_id"))?
        .to_string();

    let poll_budget_seconds = document_poll_budget_seconds(expected_pages);
    let deadline = Instant::now() + Duration::from_secs(poll_budget_seconds);
    let mut poll_count = 0_u32;
    let (parse_result_url, markdown_url) = loop {
        ensure_not_cancelled(is_cancelled)?;
        if Instant::now() >= deadline {
            return Err(BaiduOcrError::new(format!(
                "UPSTREAM_FAILURE: 百度文档解析等待超过 {} 秒",
                poll_budget_seconds
            )));
        }
        sleep_with_cancel(
            Duration::from_secs(BAIDU_DOCUMENT_POLL_INTERVAL_SECONDS),
            is_cancelled,
        )
        .await?;
        poll_count += 1;
        on_poll(poll_count);
        let query = post_baidu_form(
            "百度文档解析查询",
            BAIDU_DOCUMENT_PARSE_QUERY_URL,
            config,
            &[("task_id".to_string(), task_id.clone())],
            false,
            is_cancelled,
        )
        .await?;
        let result = query.get("result").unwrap_or(&query);
        match result.get("status").and_then(Value::as_str).unwrap_or("") {
            "pending" | "running" => continue,
            "success" => {
                let parse_url = result
                    .get("parse_result_url")
                    .and_then(Value::as_str)
                    .filter(|value| !value.trim().is_empty())
                    .map(str::to_string);
                let markdown_url = result
                    .get("markdown_url")
                    .and_then(Value::as_str)
                    .filter(|value| !value.trim().is_empty())
                    .map(str::to_string);
                if parse_url.is_none() && markdown_url.is_none() {
                    return Err(BaiduOcrError::new(
                        "UPSTREAM_FAILURE: 百度文档解析未返回结果下载地址",
                    ));
                }
                break (parse_url, markdown_url);
            }
            "failed" => {
                let task_error = result
                    .get("task_error")
                    .and_then(Value::as_str)
                    .unwrap_or("任务失败");
                return Err(BaiduOcrError::new(format!(
                    "UPSTREAM_FAILURE: 百度文档解析失败：{}",
                    task_error
                )));
            }
            status => {
                return Err(BaiduOcrError::new(format!(
                    "UPSTREAM_FAILURE: 百度文档解析返回未知任务状态：{}",
                    status
                )));
            }
        }
    };

    let mut diagnostics = DocumentParseDiagnostics::default();
    let mut last_parse_error: Option<BaiduOcrError> = None;
    let mut downloaded_parse_json = false;
    if let Some(parse_result_url) = parse_result_url.as_deref() {
        let parsed_url = parse_official_baidu_result_url(parse_result_url)?;
        for attempt in 0..=BAIDU_DOCUMENT_RESULT_RETRY_DELAYS_SECONDS.len() {
            if attempt > 0 {
                sleep_with_cancel(
                    Duration::from_secs(BAIDU_DOCUMENT_RESULT_RETRY_DELAYS_SECONDS[attempt - 1]),
                    is_cancelled,
                )
                .await?;
            }
            let body =
                match download_baidu_result_once(&parsed_url, "下载百度文档解析结果", is_cancelled)
                    .await
                {
                    Ok(body) => body,
                    Err(error) => {
                        let retryable = should_retry_document_result_error(&error);
                        last_parse_error = Some(error);
                        if retryable && attempt < BAIDU_DOCUMENT_RESULT_RETRY_DELAYS_SECONDS.len() {
                            continue;
                        }
                        break;
                    }
                };
            let parsed = match serde_json::from_str::<Value>(&body) {
                Ok(parsed) => parsed,
                Err(error) => {
                    last_parse_error = Some(BaiduOcrError::new(format!(
                        "UPSTREAM_FAILURE: 解析百度文档解析结果失败：{}",
                        error
                    )));
                    if attempt < BAIDU_DOCUMENT_RESULT_RETRY_DELAYS_SECONDS.len() {
                        continue;
                    }
                    break;
                }
            };
            downloaded_parse_json = true;
            let (raw_pages, current_diagnostics) = document_parse_text_pages(&parsed);
            diagnostics = current_diagnostics;
            let pages = map_pages(raw_pages, expected_pages)?;
            if !pages.is_empty() {
                let backend = BaiduOcrMode::DocumentParse.backend_id().to_string();
                let page_backends = pages
                    .keys()
                    .copied()
                    .map(|page_number| (page_number, backend.clone()))
                    .collect();
                return Ok(BaiduOcrOutput {
                    pages,
                    backend,
                    page_backends,
                });
            }
        }
    }

    if let Some(markdown_url) = markdown_url.as_deref() {
        let parsed_url = parse_official_baidu_result_url(markdown_url)?;
        let mut last_markdown_error = None;
        for attempt in 0..=BAIDU_DOCUMENT_RESULT_RETRY_DELAYS_SECONDS.len() {
            if attempt > 0 {
                sleep_with_cancel(
                    Duration::from_secs(BAIDU_DOCUMENT_RESULT_RETRY_DELAYS_SECONDS[attempt - 1]),
                    is_cancelled,
                )
                .await?;
            }
            match download_baidu_result_once(
                &parsed_url,
                "下载百度文档解析 Markdown 结果",
                is_cancelled,
            )
            .await
            {
                Ok(markdown) => {
                    let pages = document_markdown_pages(&markdown, expected_pages)?;
                    if !pages.is_empty() {
                        let backend = BaiduOcrMode::DocumentParse.backend_id().to_string();
                        let page_backends = pages
                            .keys()
                            .copied()
                            .map(|page_number| (page_number, backend.clone()))
                            .collect();
                        return Ok(BaiduOcrOutput {
                            pages,
                            backend,
                            page_backends,
                        });
                    }
                }
                Err(error) => {
                    let retryable = should_retry_document_result_error(&error);
                    last_markdown_error = Some(error);
                    if !retryable {
                        break;
                    }
                }
            }
        }
        if !downloaded_parse_json {
            if let Some(error) = last_markdown_error {
                return Err(error);
            }
        }
    }

    if downloaded_parse_json {
        let message = format!(
            "UPSTREAM_FAILURE: 百度文档解析未返回可用文本（{}）",
            diagnostics.summary()
        );
        if expected_pages.map(|pages| pages.len() > 1).unwrap_or(false) {
            return Err(BaiduOcrError::page_mapping(message));
        }
        return Err(BaiduOcrError::new(message));
    }
    if let Some(error) = last_parse_error {
        return Err(error);
    }
    let message = "UPSTREAM_FAILURE: 百度文档解析未返回可安全使用的结果";
    if expected_pages.map(|pages| pages.len() > 1).unwrap_or(false) {
        return Err(BaiduOcrError::page_mapping(message));
    }
    Err(BaiduOcrError::new(message))
}

fn sync_file_field(mime_type: &str) -> Option<&'static str> {
    if mime_type.starts_with("image/") {
        return Some("image");
    }
    if mime_type == "application/pdf" {
        return Some("pdf_file");
    }
    None
}

fn accurate_basic_text(payload: &Value) -> String {
    let words = payload
        .get("words_result")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|item| item.get("words").and_then(Value::as_str))
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_string)
        .collect::<Vec<_>>();
    let mut used = HashSet::new();
    let mut paragraphs = Vec::new();
    if let Some(results) = payload.get("paragraphs_result").and_then(Value::as_array) {
        for paragraph in results {
            let lines = paragraph
                .get("words_result_idx")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_u64)
                .filter_map(|index| {
                    let index = index as usize;
                    used.insert(index);
                    words.get(index).cloned()
                })
                .collect::<Vec<_>>();
            if !lines.is_empty() {
                paragraphs.push(lines.join("\n"));
            }
        }
    }
    paragraphs.extend(
        words
            .into_iter()
            .enumerate()
            .filter(|(index, _)| !used.contains(index))
            .map(|(_, text)| text),
    );
    paragraphs.join("\n\n")
}

fn value_index(value: Option<&Value>) -> Option<usize> {
    let value = value?;
    value.as_u64().map(|number| number as usize).or_else(|| {
        value
            .as_array()?
            .first()?
            .as_u64()
            .map(|number| number as usize)
    })
}

fn escape_table_cell(text: &str) -> String {
    text.replace('|', "\\|")
        .replace(['\r', '\n'], " ")
        .trim()
        .to_string()
}

fn render_office_table(table: &Value) -> String {
    let mut rows = Vec::<Vec<String>>::new();
    if let Some(cells) = table.get("body").and_then(Value::as_array) {
        let row_count = cells
            .iter()
            .filter_map(|cell| {
                value_index(cell.get("row_end"))
                    .or_else(|| value_index(cell.get("row_start")).map(|value| value + 1))
            })
            .max()
            .unwrap_or(0)
            .max(1);
        let column_count = cells
            .iter()
            .filter_map(|cell| {
                value_index(cell.get("col_end"))
                    .or_else(|| value_index(cell.get("col_start")).map(|value| value + 1))
            })
            .max()
            .unwrap_or(0)
            .max(1);
        rows = vec![vec![String::new(); column_count]; row_count];
        for cell in cells {
            let row = value_index(cell.get("row_start")).unwrap_or(0);
            let column = value_index(cell.get("col_start")).unwrap_or(0);
            let text = cell.get("words").and_then(Value::as_str).unwrap_or("");
            if let Some(target) = rows.get_mut(row).and_then(|items| items.get_mut(column)) {
                *target = escape_table_cell(text);
            }
        }
    }
    if rows.is_empty() {
        let header = table
            .get("header")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|item| item.get("words").and_then(Value::as_str))
            .map(escape_table_cell)
            .collect::<Vec<_>>();
        if !header.is_empty() {
            rows.push(header);
        }
    }
    if rows.is_empty() {
        return String::new();
    }
    let columns = rows.iter().map(Vec::len).max().unwrap_or(1).max(1);
    for row in &mut rows {
        row.resize(columns, String::new());
    }
    let mut output = vec![format!("| {} |", rows[0].join(" | "))];
    output.push(format!("| {} |", vec!["---"; columns].join(" | ")));
    for row in rows.into_iter().skip(1) {
        output.push(format!("| {} |", row.join(" | ")));
    }
    output.join("\n")
}

fn office_result_texts(payload: &Value) -> Vec<String> {
    payload
        .get("results")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|result| {
            result
                .get("words")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|word| word.get("word").and_then(Value::as_str))
                .map(str::trim)
                .filter(|text| !text.is_empty())
                .collect::<Vec<_>>()
                .join("\n")
        })
        .filter(|text| !text.is_empty())
        .collect()
}

fn office_document_text(payload: &Value) -> String {
    let results = office_result_texts(payload);
    let tables = payload
        .get("tables_result")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut table_index = 0;
    let mut used_results = HashSet::new();
    let mut sections = Vec::new();

    if let Some(layouts) = payload.get("layouts").and_then(Value::as_array) {
        for layout in layouts {
            let kind = layout
                .get("layout")
                .and_then(Value::as_str)
                .unwrap_or("text");
            let indices = layout
                .get("layout_idx")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_u64)
                .map(|value| value as usize)
                .collect::<Vec<_>>();
            let text = indices
                .iter()
                .filter_map(|index| {
                    used_results.insert(*index);
                    results.get(*index).cloned()
                })
                .collect::<Vec<_>>()
                .join("\n");
            let rendered = match kind {
                "table" => {
                    let table = tables
                        .get(table_index)
                        .map(render_office_table)
                        .unwrap_or_default();
                    table_index += 1;
                    table
                }
                "title" | "text_title" | "doc_title" | "table_title" | "figure_title" => {
                    if text.is_empty() {
                        String::new()
                    } else {
                        format!("## {}", text.replace('\n', " "))
                    }
                }
                "seal" => {
                    if text.is_empty() {
                        String::new()
                    } else {
                        format!("> 印章：{}", text.replace('\n', " "))
                    }
                }
                _ => text,
            };
            if !rendered.trim().is_empty() {
                sections.push(rendered);
            }
        }
    }
    for table in tables.iter().skip(table_index) {
        let rendered = render_office_table(table);
        if !rendered.is_empty() {
            sections.push(rendered);
        }
    }
    sections.extend(
        results
            .into_iter()
            .enumerate()
            .filter(|(index, _)| !used_results.contains(index))
            .map(|(_, text)| text),
    );
    sections.join("\n\n")
}

async fn sync_ocr(
    config: &BaiduOcrConfig,
    mode: BaiduOcrMode,
    bytes: &[u8],
    mime_type: &str,
    expected_page: u32,
    is_cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<BaiduOcrOutput, BaiduOcrError> {
    let raw_max_bytes = sync_raw_max_bytes(mode);
    if bytes.len() > raw_max_bytes {
        return Err(BaiduOcrError::new(format!(
            "INPUT_TOO_HEAVY: 百度同步 OCR 输入为 {:.1} MB，超过安全上限 {:.1} MB",
            bytes.len() as f64 / 1_048_576.0,
            raw_max_bytes as f64 / 1_048_576.0
        )));
    }
    let field = sync_file_field(mime_type).ok_or_else(|| {
        BaiduOcrError::new("UNSUPPORTED_FORMAT: 当前百度同步 OCR 模式不支持此文件格式")
    })?;
    let mut form = vec![(field.to_string(), STANDARD.encode(bytes))];
    if field == "pdf_file" {
        form.push(("pdf_file_num".to_string(), "1".to_string()));
    }
    let (url, service_name) = match mode {
        BaiduOcrMode::AccurateBasic => {
            form.push(("paragraph".to_string(), "true".to_string()));
            form.push(("detect_direction".to_string(), "true".to_string()));
            (BAIDU_ACCURATE_BASIC_URL, mode.label())
        }
        BaiduOcrMode::OfficeDocument => {
            form.push(("detect_direction".to_string(), "true".to_string()));
            form.push(("layout_analysis".to_string(), "true".to_string()));
            form.push(("recg_tables".to_string(), "true".to_string()));
            form.push(("recog_seal".to_string(), "true".to_string()));
            (BAIDU_OFFICE_DOCUMENT_URL, mode.label())
        }
        BaiduOcrMode::DocumentParse => unreachable!("document parse is handled separately"),
    };
    let payload = post_baidu_form(service_name, url, config, &form, true, is_cancelled).await?;
    let text = match mode {
        BaiduOcrMode::AccurateBasic => accurate_basic_text(&payload),
        BaiduOcrMode::OfficeDocument => office_document_text(&payload),
        BaiduOcrMode::DocumentParse => String::new(),
    };
    let text = normalize_text(&text);
    if text.is_empty() {
        return Err(BaiduOcrError::new(format!(
            "UPSTREAM_FAILURE: {}未返回可用文本",
            service_name
        )));
    }
    let backend = mode.backend_id().to_string();
    Ok(BaiduOcrOutput {
        pages: BTreeMap::from([(expected_page, text)]),
        backend: backend.clone(),
        page_backends: BTreeMap::from([(expected_page, backend)]),
    })
}

pub async fn recognize(
    config: &BaiduOcrConfig,
    bytes: &[u8],
    file_name: &str,
    mime_type: &str,
    expected_pages: Option<&[u32]>,
    is_cancelled: &(dyn Fn() -> bool + Sync),
    on_poll: &(dyn Fn(u32) + Sync),
) -> Result<BaiduOcrOutput, BaiduOcrError> {
    let api_key = config.api_key.trim();
    let secret_key = config.secret_key.trim();
    if api_key.is_empty() || secret_key.is_empty() {
        return Err(BaiduOcrError::new(
            "MISSING_CONFIG: 百度 OCR API Key 与 Secret Key 需要同时填写",
        ));
    }
    let normalized = BaiduOcrConfig {
        api_key: api_key.to_string(),
        secret_key: secret_key.to_string(),
        mode: config.mode,
    };
    let compatibility_route =
        should_use_document_parse_compatibility_route(normalized.mode, mime_type, bytes.len());
    let effective_mode = if compatibility_route {
        BaiduOcrMode::DocumentParse
    } else {
        normalized.mode
    };
    match effective_mode {
        BaiduOcrMode::DocumentParse => {
            let mut output = document_parse(
                &normalized,
                bytes,
                file_name,
                expected_pages,
                is_cancelled,
                on_poll,
            )
            .await?;
            if compatibility_route {
                let compatibility_backend = normalized
                    .mode
                    .compatibility_backend_id()
                    .unwrap_or(normalized.mode.backend_id())
                    .to_string();
                output.backend = compatibility_backend.clone();
                for backend in output.page_backends.values_mut() {
                    *backend = compatibility_backend.clone();
                }
            }
            Ok(output)
        }
        mode => {
            let expected_page = expected_pages
                .and_then(|pages| pages.first().copied())
                .unwrap_or(1);
            sync_ocr(
                &normalized,
                mode,
                bytes,
                mime_type,
                expected_page,
                is_cancelled,
            )
            .await
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accurate_basic_prefers_paragraph_groups() {
        let payload = serde_json::json!({
            "words_result": [
                {"words": "第一行"},
                {"words": "第二行"},
                {"words": "尾注"}
            ],
            "paragraphs_result": [{"words_result_idx": [0, 1]}]
        });
        assert_eq!(accurate_basic_text(&payload), "第一行\n第二行\n\n尾注");
    }

    #[test]
    fn office_document_renders_titles_and_tables() {
        let payload = serde_json::json!({
            "results": [
                {"words": [{"word": "买卖合同"}]},
                {"words": [{"word": "正文内容"}]}
            ],
            "layouts": [
                {"layout": "doc_title", "layout_idx": [0]},
                {"layout": "text", "layout_idx": [1]},
                {"layout": "table", "layout_idx": []}
            ],
            "tables_result": [{
                "body": [
                    {"row_start": 0, "row_end": 1, "col_start": 0, "col_end": 1, "words": "名称"},
                    {"row_start": 0, "row_end": 1, "col_start": 1, "col_end": 2, "words": "金额"},
                    {"row_start": 1, "row_end": 2, "col_start": 0, "col_end": 1, "words": "货款"},
                    {"row_start": 1, "row_end": 2, "col_start": 1, "col_end": 2, "words": "100"}
                ]
            }]
        });
        let text = office_document_text(&payload);
        assert!(text.contains("## 买卖合同"));
        assert!(text.contains("| 名称 | 金额 |"));
        assert!(text.contains("| 货款 | 100 |"));
    }

    #[test]
    fn maps_zero_based_document_pages_to_expected_pdf_pages() {
        let pages = map_pages(
            vec![(0, "第一页".to_string()), (1, "第二页".to_string())],
            Some(&[8, 9]),
        )
        .expect("matching page counts should map by position");
        assert_eq!(pages.get(&8).map(String::as_str), Some("第一页"));
        assert_eq!(pages.get(&9).map(String::as_str), Some("第二页"));
    }

    #[test]
    fn empty_document_pages_do_not_shift_following_page_numbers() {
        let pages = map_pages(
            vec![(0, String::new()), (1, "第二页".to_string())],
            Some(&[8, 9]),
        )
        .expect("empty page entries still preserve positional alignment");
        assert!(!pages.contains_key(&8));
        assert_eq!(pages.get(&9).map(String::as_str), Some("第二页"));
    }

    #[test]
    fn missing_document_page_entry_requests_page_by_page_retry() {
        let error = map_pages(
            vec![(0, "第一页".to_string()), (2, "第三页".to_string())],
            Some(&[8, 9, 10]),
        )
        .expect_err("missing entries must never be silently shifted");

        assert!(error.should_retry_page_by_page());
        assert!(error.message.contains("返回 2 个页面条目，预期 3 个"));
    }

    #[test]
    fn single_expected_page_joins_all_returned_page_text() {
        let pages = map_pages(
            vec![(1, "上半页".to_string()), (0, "下半页".to_string())],
            Some(&[12]),
        )
        .expect("single-page requests can safely join split results");

        assert_eq!(pages.get(&12).map(String::as_str), Some("下半页\n\n上半页"));
    }

    #[test]
    fn normalize_text_removes_only_the_page_marker_token() {
        assert_eq!(normalize_text("MAOTOUYING_PAGE_0008 借款合同"), "借款合同");
        assert_eq!(normalize_text("MAOTOUYING-PAGE-0008 借款合同"), "借款合同");
        assert_eq!(normalize_text("MAOTOUYING_PAGE_0008\n借款合同"), "借款合同");
    }

    #[test]
    fn accurate_basic_images_above_three_mb_use_document_parse_compatibility() {
        assert!(!should_use_document_parse_compatibility_route(
            BaiduOcrMode::AccurateBasic,
            "image/jpeg",
            BAIDU_ACCURATE_BASIC_RAW_MAX_BYTES,
        ));
        assert!(should_use_document_parse_compatibility_route(
            BaiduOcrMode::AccurateBasic,
            "image/jpeg",
            BAIDU_ACCURATE_BASIC_RAW_MAX_BYTES + 1,
        ));
        assert!(!should_use_document_parse_compatibility_route(
            BaiduOcrMode::OfficeDocument,
            "image/jpeg",
            BAIDU_ACCURATE_BASIC_RAW_MAX_BYTES + 1,
        ));
    }

    #[test]
    fn document_poll_budget_scales_with_page_count_and_is_capped() {
        assert_eq!(document_poll_budget_seconds(Some(&[1])), 600);
        assert_eq!(document_poll_budget_seconds(Some(&[1, 2, 3])), 640);
        let many_pages = (1..=100).collect::<Vec<_>>();
        assert_eq!(document_poll_budget_seconds(Some(&many_pages)), 1200);
    }

    #[test]
    fn document_parse_prefers_page_text() {
        let payload = serde_json::json!({
            "pages": [{
                "page_num": 0,
                "text": "页面正文",
                "layouts": [{"text": "布局备用正文"}],
                "tables": [{"markdown": "| 表格备用正文 |"}]
            }]
        });
        let (pages, diagnostics) = document_parse_text_pages(&payload);
        assert_eq!(pages, vec![(0, "页面正文".to_string())]);
        assert_eq!(diagnostics.page_text_count, 1);
        assert_eq!(diagnostics.layout_text_count, 1);
        assert_eq!(diagnostics.table_markdown_count, 1);
    }

    #[test]
    fn document_parse_uses_layout_text_when_page_text_is_empty() {
        let payload = serde_json::json!({
            "pages": [{"page_num": 0, "text": ""}],
            "layouts": [
                {"page_num": 0, "text": "第一段"},
                {"page_num": 0, "text": "第二段"}
            ],
            "tables": [{"page_num": 0, "markdown": "| 不应重复加入 |"}]
        });
        let (pages, diagnostics) = document_parse_text_pages(&payload);
        assert_eq!(pages, vec![(0, "第一段\n\n第二段".to_string())]);
        assert_eq!(diagnostics.page_count, 1);
        assert_eq!(diagnostics.layout_text_count, 2);
    }

    #[test]
    fn document_parse_uses_table_markdown_as_final_text_fallback() {
        let payload = serde_json::json!({
            "result": {
                "pages": [{"page_num": 1, "text": ""}],
                "layouts": [{"page_num": 1, "text": ""}],
                "tables": [{"page_num": 1, "markdown": "| 名称 | 金额 |\n| --- | --- |\n| 货款 | 100 |"}]
            }
        });
        let (pages, diagnostics) = document_parse_text_pages(&payload);
        assert_eq!(
            pages,
            vec![(
                1,
                "| 名称 | 金额 |\n| --- | --- |\n| 货款 | 100 |".to_string()
            )]
        );
        assert_eq!(diagnostics.table_markdown_count, 1);
    }

    #[test]
    fn document_result_retry_only_accepts_transient_failures() {
        assert!(should_retry_document_result_error(&BaiduOcrError::new(
            "UPSTREAM_FAILURE: 下载失败（HTTP 429）：限流"
        )));
        assert!(should_retry_document_result_error(&BaiduOcrError::new(
            "UPSTREAM_FAILURE: 下载请求超时（180 秒）"
        )));
        assert!(!should_retry_document_result_error(&BaiduOcrError::new(
            "UPSTREAM_FAILURE: 下载失败（HTTP 403）：拒绝访问"
        )));
    }

    #[test]
    fn multi_page_markdown_uses_embedded_page_markers() {
        let pages = document_markdown_pages(
            "MAOTOUYING_PAGE_0008_BEGIN\n第一页正文\nMAOTOUYING_PAGE_0008_END\n\
             MAOTOUYING_PAGE_0009_BEGIN\n第二页正文\nMAOTOUYING_PAGE_0009_END",
            Some(&[8, 9]),
        )
        .expect("page markers should be recoverable");

        assert_eq!(pages.get(&8).map(String::as_str), Some("第一页正文"));
        assert_eq!(pages.get(&9).map(String::as_str), Some("第二页正文"));
    }

    #[test]
    fn legacy_multi_page_markers_request_page_by_page_retry() {
        let error = document_markdown_pages(
            "MAOTOUYING_PAGE_0008\n第一页正文\n\nMAOTOUYING_PAGE_0009\n第二页正文",
            Some(&[8, 9]),
        )
        .expect_err("legacy markers must not be treated as stable page boundaries");

        assert!(error.should_retry_page_by_page());
        assert!(error.message.contains("无法恢复 2 页的稳定页边界"));
    }

    #[test]
    fn multi_page_markdown_without_markers_requests_page_by_page_retry() {
        let error = document_markdown_pages("这是整份文档的 Markdown", Some(&[8, 9]))
            .expect_err("unmapped multi-page markdown must not be assigned to one page");

        assert!(error.should_retry_page_by_page());
        assert!(error.message.contains("无法恢复 2 页的稳定页边界"));
    }

    #[test]
    fn single_page_markdown_can_be_safely_assigned_to_expected_page() {
        let pages = document_markdown_pages("单页完整正文", Some(&[12]))
            .expect("single-page markdown should be usable");

        assert_eq!(pages.get(&12).map(String::as_str), Some("单页完整正文"));
    }
}
