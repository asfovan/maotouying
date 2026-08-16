use std::collections::HashMap;
use std::future::Future;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, CONTENT_TYPE};
use serde::{Deserialize, Serialize};
use tauri::{Emitter, WebviewWindow};

struct ActiveLlmStream {
    handle: Option<tauri::async_runtime::JoinHandle<()>>,
    cancelled: bool,
}

static ACTIVE_LLM_STREAMS: OnceLock<Mutex<HashMap<String, ActiveLlmStream>>> = OnceLock::new();
static LLM_HTTP_CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();

const LLM_STREAM_META_EVENT: &str = "llm-stream-meta";
const LLM_STREAM_CHUNK_EVENT: &str = "llm-stream-chunk";
const LLM_STREAM_DONE_EVENT: &str = "llm-stream-done";
const LLM_STREAM_ERROR_EVENT: &str = "llm-stream-error";
const LLM_ERROR_BODY_MAX_BYTES: usize = 256 * 1024;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmStreamRequest {
    request_id: String,
    url: String,
    headers: HashMap<String, String>,
    body: serde_json::Value,
    #[serde(default)]
    timeout_ms: Option<u64>,
    #[serde(default)]
    idle_timeout_ms: Option<u64>,
}

#[derive(Debug, Clone, Copy)]
enum LlmWaitStage {
    ResponseStart,
    ResponseChunk,
}

fn format_idle_timeout(duration: Duration) -> String {
    let seconds = duration.as_secs();
    if seconds > 0 && seconds % 60 == 0 {
        format!("{} 分钟", seconds / 60)
    } else if seconds > 0 {
        format!("{} 秒", seconds)
    } else {
        format!("{} 毫秒", duration.as_millis())
    }
}

fn llm_request_error(stage: LlmWaitStage, error: reqwest::Error) -> String {
    match stage {
        LlmWaitStage::ResponseStart => {
            if error.is_timeout() {
                "UPSTREAM_FAILURE: LLM 请求超时，请重试。".to_string()
            } else if error.is_connect() {
                "UPSTREAM_FAILURE: 无法连接到 LLM 服务，请检查网络后重试。".to_string()
            } else {
                format!("UPSTREAM_FAILURE: LLM 请求失败：{}", error)
            }
        }
        LlmWaitStage::ResponseChunk => {
            if error.is_timeout() {
                "UPSTREAM_FAILURE: LLM 流式响应读取超时，请重试。".to_string()
            } else if error.is_body() || error.is_decode() {
                "UPSTREAM_FAILURE: LLM 流式响应传输中断，请重试。".to_string()
            } else {
                "UPSTREAM_FAILURE: LLM 流式响应读取失败，请重试。".to_string()
            }
        }
    }
}

async fn wait_for_llm_io<T, F>(
    future: F,
    idle_timeout: Option<Duration>,
    stage: LlmWaitStage,
) -> Result<T, String>
where
    F: Future<Output = Result<T, reqwest::Error>>,
{
    let result = if let Some(idle_timeout) = idle_timeout {
        tokio::time::timeout(idle_timeout, future)
            .await
            .map_err(|_| {
                format!(
                    "UPSTREAM_FAILURE: LLM 流式响应空闲超时：连续{}未收到数据，请重试。",
                    format_idle_timeout(idle_timeout)
                )
            })?
    } else {
        future.await
    };
    result.map_err(|error| llm_request_error(stage, error))
}

async fn read_response_body(
    response: &mut reqwest::Response,
    idle_timeout: Option<Duration>,
    max_bytes: usize,
) -> Result<Vec<u8>, String> {
    let mut body = Vec::with_capacity(max_bytes.min(16 * 1024));
    loop {
        match wait_for_llm_io(response.chunk(), idle_timeout, LlmWaitStage::ResponseChunk).await? {
            Some(bytes) => {
                if append_response_body_chunk(&mut body, &bytes, max_bytes) {
                    return Ok(body);
                }
            }
            None => return Ok(body),
        }
    }
}

fn append_response_body_chunk(body: &mut Vec<u8>, chunk: &[u8], max_bytes: usize) -> bool {
    let remaining = max_bytes.saturating_sub(body.len());
    body.extend_from_slice(&chunk[..chunk.len().min(remaining)]);
    body.len() >= max_bytes
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct LlmStreamMetaPayload {
    request_id: String,
    content_type: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct LlmStreamChunkPayload {
    request_id: String,
    bytes: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct LlmStreamDonePayload {
    request_id: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct LlmStreamErrorPayload {
    request_id: String,
    message: String,
}

fn active_streams() -> &'static Mutex<HashMap<String, ActiveLlmStream>> {
    ACTIVE_LLM_STREAMS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn llm_http_client() -> Result<&'static reqwest::Client, String> {
    match LLM_HTTP_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .pool_idle_timeout(Duration::from_secs(120))
            .tcp_keepalive(Duration::from_secs(60))
            .build()
            .map_err(|error| format!("UPSTREAM_FAILURE: Failed to create HTTP client: {}", error))
    }) {
        Ok(client) => Ok(client),
        Err(error) => Err(error.clone()),
    }
}

fn insert_active_stream(request_id: String) {
    if let Ok(mut streams) = active_streams().lock() {
        if let Some(existing) = streams.insert(
            request_id,
            ActiveLlmStream {
                handle: None,
                cancelled: false,
            },
        ) {
            if let Some(handle) = existing.handle {
                handle.abort();
            }
        }
    }
}

fn active_stream_cancelled(request_id: &str) -> bool {
    active_streams()
        .lock()
        .ok()
        .and_then(|streams| streams.get(request_id).map(|stream| stream.cancelled))
        .unwrap_or(true)
}

fn attach_active_stream_handle(request_id: String, handle: tauri::async_runtime::JoinHandle<()>) {
    if let Ok(mut streams) = active_streams().lock() {
        match streams.get_mut(&request_id) {
            Some(stream) if stream.cancelled => {
                streams.remove(&request_id);
                handle.abort();
            }
            Some(stream) => {
                stream.handle = Some(handle);
            }
            None => {
                handle.abort();
            }
        }
    }
}

fn finish_active_stream(request_id: &str) {
    if let Ok(mut streams) = active_streams().lock() {
        streams.remove(request_id);
    }
}

fn cancel_active_stream(request_id: &str) {
    if let Ok(mut streams) = active_streams().lock() {
        let mut remove = false;
        if let Some(stream) = streams.get_mut(request_id) {
            stream.cancelled = true;
            if let Some(handle) = stream.handle.take() {
                handle.abort();
                remove = true;
            }
        }
        if remove {
            streams.remove(request_id);
        }
    }
}

pub(crate) const ALLOWED_LLM_URL_PREFIXES: &[&str] = &[
    "https://api.zhenguo.ai/",
    "https://api.deepseek.com/",
    "https://api.moonshot.cn/",
    "https://api.minimax.chat/",
    "https://open.bigmodel.cn/",
];

fn ensure_allowed_url(url: &str) -> Result<(), String> {
    if ALLOWED_LLM_URL_PREFIXES
        .iter()
        .any(|prefix| url.starts_with(prefix))
    {
        Ok(())
    } else {
        Err(format!(
            "UNSUPPORTED_FORMAT: Unsupported LLM proxy URL: {}",
            url
        ))
    }
}

fn build_headers(headers: HashMap<String, String>) -> Result<HeaderMap, String> {
    let mut result = HeaderMap::new();

    for (name, value) in headers {
        let header_name = HeaderName::try_from(name.as_str()).map_err(|error| {
            format!(
                "UPSTREAM_FAILURE: Invalid header name '{}': {}",
                name, error
            )
        })?;
        let header_value = HeaderValue::from_str(&value).map_err(|error| {
            format!(
                "UPSTREAM_FAILURE: Invalid header value for '{}': {}",
                name, error
            )
        })?;
        result.insert(header_name, header_value);
    }

    Ok(result)
}

fn emit_meta(window: &WebviewWindow, request_id: &str, content_type: String) {
    let _ = window.emit_to(
        "main",
        LLM_STREAM_META_EVENT,
        LlmStreamMetaPayload {
            request_id: request_id.to_string(),
            content_type,
        },
    );
}

fn emit_chunk(window: &WebviewWindow, request_id: &str, bytes: Vec<u8>) {
    // IPC carries raw network bytes as base64; this does not encode or inspect image files.
    let _ = window.emit_to(
        "main",
        LLM_STREAM_CHUNK_EVENT,
        LlmStreamChunkPayload {
            request_id: request_id.to_string(),
            bytes: STANDARD.encode(bytes),
        },
    );
}

fn emit_done(window: &WebviewWindow, request_id: &str) {
    let _ = window.emit_to(
        "main",
        LLM_STREAM_DONE_EVENT,
        LlmStreamDonePayload {
            request_id: request_id.to_string(),
        },
    );
}

fn emit_error(window: &WebviewWindow, request_id: &str, message: String) {
    let _ = window.emit_to(
        "main",
        LLM_STREAM_ERROR_EVENT,
        LlmStreamErrorPayload {
            request_id: request_id.to_string(),
            message,
        },
    );
}

#[tauri::command]
pub async fn start_llm_stream(
    window: WebviewWindow,
    request: LlmStreamRequest,
) -> Result<(), String> {
    ensure_allowed_url(&request.url)?;
    let headers = build_headers(request.headers)?;
    let request_id = request.request_id.clone();
    let request_id_for_task = request_id.clone();
    let request_body = request.body;
    let request_timeout_ms = request.timeout_ms;
    let request_idle_timeout = request.idle_timeout_ms.map(Duration::from_millis);
    let request_url = request.url;
    let window_for_task = window.clone();
    insert_active_stream(request_id.clone());

    let handle = tauri::async_runtime::spawn(async move {
        let result: Result<(), String> = if active_stream_cancelled(&request_id_for_task) {
            Ok(())
        } else {
            async {
                let client = llm_http_client()?;
                let mut request_builder = client
                    .post(&request_url)
                    .headers(headers)
                    .json(&request_body);
                if let Some(timeout_ms) = request_timeout_ms {
                    request_builder = request_builder.timeout(Duration::from_millis(timeout_ms));
                }
                let mut response = wait_for_llm_io(
                    request_builder.send(),
                    request_idle_timeout,
                    LlmWaitStage::ResponseStart,
                )
                .await?;

                if !response.status().is_success() {
                    let status = response.status();
                    let status_text = status.canonical_reason().unwrap_or("Unknown Status");
                    let body_result = read_response_body(
                        &mut response,
                        request_idle_timeout,
                        LLM_ERROR_BODY_MAX_BYTES,
                    )
                    .await;
                    let body = body_result
                        .as_ref()
                        .map(|bytes| String::from_utf8_lossy(bytes).into_owned())
                        .unwrap_or_default();
                    let detail = if body.trim().is_empty() {
                        match body_result {
                            Ok(_) => format!("HTTP {}: {}", status.as_u16(), status_text),
                            Err(error) => format!(
                                "HTTP {}: {} — 响应体读取失败：{}",
                                status.as_u16(),
                                status_text,
                                error
                            ),
                        }
                    } else {
                        format!("HTTP {}: {} — {}", status.as_u16(), status_text, body)
                    };
                    emit_error(&window_for_task, &request_id_for_task, detail);
                    return Ok(());
                }

                let content_type = response
                    .headers()
                    .get(CONTENT_TYPE)
                    .and_then(|value| value.to_str().ok())
                    .unwrap_or("")
                    .to_string();

                emit_meta(&window_for_task, &request_id_for_task, content_type.clone());

                loop {
                    let chunk = wait_for_llm_io(
                        response.chunk(),
                        request_idle_timeout,
                        LlmWaitStage::ResponseChunk,
                    )
                    .await?;

                    match chunk {
                        Some(bytes) => {
                            if !bytes.is_empty() {
                                emit_chunk(&window_for_task, &request_id_for_task, bytes.to_vec());
                            }
                        }
                        None => {
                            emit_done(&window_for_task, &request_id_for_task);
                            return Ok(());
                        }
                    }
                }
            }
            .await
        };

        if let Err(message) = result {
            emit_error(&window_for_task, &request_id_for_task, message);
        }

        finish_active_stream(&request_id_for_task);
    });

    attach_active_stream_handle(request_id, handle);

    Ok(())
}

#[tauri::command]
pub fn cancel_llm_stream(request_id: String) -> Result<(), String> {
    cancel_active_stream(&request_id);

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn llm_http_client_is_reused_between_streams() {
        let first = llm_http_client().expect("shared LLM client should build");
        let second = llm_http_client().expect("shared LLM client should be reused");
        assert!(std::ptr::eq(first, second));
    }

    #[test]
    fn response_error_body_is_capped_at_the_configured_limit() {
        let mut body = Vec::new();
        assert!(!append_response_body_chunk(&mut body, b"1234", 6));
        assert!(append_response_body_chunk(&mut body, b"56789", 6));
        assert_eq!(body, b"123456");
    }

    #[tokio::test]
    async fn idle_timeout_is_reset_for_each_successful_io_wait() {
        let idle_timeout = Some(Duration::from_millis(80));
        let first = wait_for_llm_io(
            async {
                tokio::time::sleep(Duration::from_millis(50)).await;
                Ok::<_, reqwest::Error>("first")
            },
            idle_timeout,
            LlmWaitStage::ResponseChunk,
        )
        .await;
        let second = wait_for_llm_io(
            async {
                tokio::time::sleep(Duration::from_millis(50)).await;
                Ok::<_, reqwest::Error>("second")
            },
            idle_timeout,
            LlmWaitStage::ResponseChunk,
        )
        .await;

        assert_eq!(first.as_deref(), Ok("first"));
        assert_eq!(second.as_deref(), Ok("second"));
    }

    #[tokio::test]
    async fn idle_timeout_fails_when_no_bytes_arrive_within_the_window() {
        let result = wait_for_llm_io(
            async {
                tokio::time::sleep(Duration::from_millis(80)).await;
                Ok::<_, reqwest::Error>(())
            },
            Some(Duration::from_millis(20)),
            LlmWaitStage::ResponseChunk,
        )
        .await;

        assert!(result
            .expect_err("idle wait should fail")
            .contains("连续20 毫秒未收到数据"));
    }
}
