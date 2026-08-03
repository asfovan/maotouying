use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderName, HeaderValue, CONTENT_TYPE};
use serde::{Deserialize, Serialize};
use tauri::{Emitter, WebviewWindow};

static ACTIVE_LLM_STREAMS: OnceLock<Mutex<HashMap<String, tauri::async_runtime::JoinHandle<()>>>> =
    OnceLock::new();

const LLM_STREAM_META_EVENT: &str = "llm-stream-meta";
const LLM_STREAM_CHUNK_EVENT: &str = "llm-stream-chunk";
const LLM_STREAM_DONE_EVENT: &str = "llm-stream-done";
const LLM_STREAM_ERROR_EVENT: &str = "llm-stream-error";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmStreamRequest {
    request_id: String,
    url: String,
    headers: HashMap<String, String>,
    body: serde_json::Value,
    #[serde(default)]
    timeout_ms: Option<u64>,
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
    bytes: Vec<u8>,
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

fn active_streams() -> &'static Mutex<HashMap<String, tauri::async_runtime::JoinHandle<()>>> {
    ACTIVE_LLM_STREAMS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn take_active_stream(request_id: &str) -> Option<tauri::async_runtime::JoinHandle<()>> {
    active_streams()
        .lock()
        .ok()
        .and_then(|mut streams| streams.remove(request_id))
}

fn insert_active_stream(request_id: String, handle: tauri::async_runtime::JoinHandle<()>) {
    if let Ok(mut streams) = active_streams().lock() {
        if let Some(existing) = streams.insert(request_id, handle) {
            existing.abort();
        }
    }
}

fn ensure_allowed_url(url: &str) -> Result<(), String> {
    const ALLOWED_PREFIXES: &[&str] = &[
        "https://api.zhenguo.ai/",
        "https://api.deepseek.com/",
        "https://api.moonshot.cn/",
        "https://api.minimax.chat/",
        "https://open.bigmodel.cn/",
    ];

    if ALLOWED_PREFIXES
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
    let _ = window.emit(
        LLM_STREAM_META_EVENT,
        LlmStreamMetaPayload {
            request_id: request_id.to_string(),
            content_type,
        },
    );
}

fn emit_chunk(window: &WebviewWindow, request_id: &str, bytes: Vec<u8>) {
    let _ = window.emit(
        LLM_STREAM_CHUNK_EVENT,
        LlmStreamChunkPayload {
            request_id: request_id.to_string(),
            bytes,
        },
    );
}

fn emit_done(window: &WebviewWindow, request_id: &str) {
    let _ = window.emit(
        LLM_STREAM_DONE_EVENT,
        LlmStreamDonePayload {
            request_id: request_id.to_string(),
        },
    );
}

fn emit_error(window: &WebviewWindow, request_id: &str, message: String) {
    let _ = window.emit(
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
    let request_url = request.url;
    let window_for_task = window.clone();

    let handle = tauri::async_runtime::spawn(async move {
        let result: Result<(), String> = async {
            let mut client_builder =
                reqwest::Client::builder().connect_timeout(Duration::from_secs(20));

            if let Some(timeout_ms) = request_timeout_ms {
                client_builder = client_builder.timeout(Duration::from_millis(timeout_ms));
            }

            let client = client_builder.build().map_err(|error| {
                format!("UPSTREAM_FAILURE: Failed to create HTTP client: {}", error)
            })?;
            let mut response = client
                .post(&request_url)
                .headers(headers)
                .json(&request_body)
                .send()
                .await
                .map_err(|error| format!("UPSTREAM_FAILURE: Failed to send request: {}", error))?;

            if !response.status().is_success() {
                let status = response.status();
                let status_text = status.canonical_reason().unwrap_or("Unknown Status");
                let body = response.text().await.unwrap_or_default();
                let detail = if body.trim().is_empty() {
                    format!("HTTP {}: {}", status.as_u16(), status_text)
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

            if content_type.contains("application/json")
                && !content_type.contains("text/event-stream")
            {
                let body = response.text().await.map_err(|error| {
                    format!("UPSTREAM_FAILURE: Failed to read response body: {}", error)
                })?;
                if !body.is_empty() {
                    emit_chunk(&window_for_task, &request_id_for_task, body.into_bytes());
                }
                emit_done(&window_for_task, &request_id_for_task);
                return Ok(());
            }

            loop {
                let chunk = response.chunk().await.map_err(|error| {
                    format!(
                        "UPSTREAM_FAILURE: Failed to read streaming response: {}",
                        error
                    )
                })?;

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
        .await;

        if let Err(message) = result {
            emit_error(&window_for_task, &request_id_for_task, message);
        }

        let _ = take_active_stream(&request_id_for_task);
    });

    insert_active_stream(request_id, handle);

    Ok(())
}

#[tauri::command]
pub fn cancel_llm_stream(request_id: String) -> Result<(), String> {
    if let Some(handle) = take_active_stream(&request_id) {
        handle.abort();
    }

    Ok(())
}
