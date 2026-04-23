use std::fs;
use std::path::Path;
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{Emitter, WebviewWindow};

use crate::commands::fs::preprocess_file;

const DOCUMENT_READ_PROGRESS_EVENT: &str = "document-read-progress";
const DEFAULT_GLM_OCR_API_URL: &str = "https://api.z.ai/api/paas/v4/layout_parsing";
const DEFAULT_GLM_OCR_MODEL: &str = "glm-ocr";
const OCR_CONNECT_TIMEOUT_SECONDS: u64 = 20;
const OCR_REQUEST_TIMEOUT_SECONDS: u64 = 180;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct OcrConfig {
    pub engine: String,
    pub api_url: String,
    pub api_key: String,
    pub model: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct DocumentReadResult {
    pub markdown: String,
    pub used_ocr: bool,
    #[serde(default)]
    pub warnings: Vec<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DocumentReadProgressPayload {
    request_id: String,
    stage: String,
    message: String,
}

#[derive(Debug, Deserialize)]
struct GlmOcrResponse {
    md_results: Option<String>,
    markdown_result: Option<String>,
}

#[tauri::command]
pub async fn read_document_as_markdown(
    window: WebviewWindow,
    path: String,
    request_id: Option<String>,
    ocr_config: Option<OcrConfig>,
) -> Result<DocumentReadResult, String> {
    let file_path = Path::new(&path);
    if !file_path.exists() {
        return Err(format!("文件不存在：{}", path));
    }
    if !file_path.is_file() {
        return Err(format!("路径不是文件：{}", path));
    }

    let request_id = request_id.unwrap_or_else(|| format!("document-read-{}", chrono::Utc::now().timestamp_millis()));
    let ext = extension(file_path);

    match ext.as_str() {
        "docx" => read_docx_as_markdown(&window, &request_id, path).await,
        "pdf" => read_pdf_as_markdown(&window, &request_id, path, ocr_config).await,
        ext if is_image_extension(ext) => {
            let config = require_glm_ocr_config(ocr_config)?;
            perform_glm_ocr(&window, &request_id, path, &config, "正在提交图片到 GLM-OCR...").await
        }
        _ => Err(format!("暂不支持该文档类型：.{}", ext)),
    }
}

async fn read_docx_as_markdown(
    window: &WebviewWindow,
    request_id: &str,
    path: String,
) -> Result<DocumentReadResult, String> {
    emit_progress(window, request_id, "docx-structured", "正在解析 DOCX 正文结构...");
    let markdown = extract_structured_markdown(path)
        .await
        .map_err(|error| format!("DOCX 结构化解析失败：{}", error))?;

    if !has_usable_markdown(&markdown) {
        return Err("DOCX 未提取到可用正文，请检查文件是否损坏或版式是否超出当前结构化解析范围。".to_string());
    }

    emit_progress(window, request_id, "completed", "DOCX 结构化解析完成。");
    Ok(DocumentReadResult {
        markdown,
        used_ocr: false,
        warnings: Vec::new(),
    })
}

async fn read_pdf_as_markdown(
    window: &WebviewWindow,
    request_id: &str,
    path: String,
    ocr_config: Option<OcrConfig>,
) -> Result<DocumentReadResult, String> {
    emit_progress(window, request_id, "pdf-text-layer", "正在检查 PDF 是否带有可提取文字层...");

    match extract_structured_markdown(path.clone()).await {
        Ok(markdown) if has_usable_markdown(&markdown) => {
            emit_progress(window, request_id, "completed", "已直接提取 PDF 文字层。");
            Ok(DocumentReadResult {
                markdown,
                used_ocr: false,
                warnings: Vec::new(),
            })
        }
        Ok(_) => {
            let config = require_glm_ocr_config(ocr_config)?;
            perform_glm_ocr(
                window,
                request_id,
                path,
                &config,
                "未检测到稳定文字层，正在切换到 GLM-OCR...",
            )
            .await
        }
        Err(error) => {
            let config = require_glm_ocr_config(ocr_config).map_err(|_| {
                format!("PDF 文字层提取失败：{}；同时当前未启用可用的 GLM-OCR 引擎。", error)
            })?;
            perform_glm_ocr(
                window,
                request_id,
                path,
                &config,
                "PDF 文字层提取失败，正在切换到 GLM-OCR...",
            )
            .await
        }
    }
}

async fn extract_structured_markdown(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || preprocess_file(path))
        .await
        .map_err(|error| format!("文档解析线程失败：{}", error))?
}

fn has_usable_markdown(markdown: &str) -> bool {
    let trimmed = markdown.trim();
    !trimmed.is_empty() && trimmed != "no preprocessing needed" && !is_extraction_placeholder(trimmed)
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

fn require_glm_ocr_config(ocr_config: Option<OcrConfig>) -> Result<OcrConfig, String> {
    let config = ocr_config.ok_or_else(|| {
        "当前未启用 OCR 引擎。请先在设置中选择“GLM-OCR API”，再重试扫描 PDF 或图片。".to_string()
    })?;

    if config.engine.trim() != "glm" {
        return Err("当前仅支持 GLM-OCR API 作为 OCR 引擎。".to_string());
    }

    let api_key = config.api_key.trim().to_string();
    if api_key.is_empty() {
        return Err("请先在设置中填写 GLM-OCR API Key。".to_string());
    }

    let api_url = if config.api_url.trim().is_empty() {
        DEFAULT_GLM_OCR_API_URL.to_string()
    } else {
        config.api_url.trim().to_string()
    };

    let model = if config.model.trim().is_empty() {
        DEFAULT_GLM_OCR_MODEL.to_string()
    } else {
        config.model.trim().to_string()
    };

    Ok(OcrConfig {
        engine: "glm".to_string(),
        api_url,
        api_key,
        model,
    })
}

async fn perform_glm_ocr(
    window: &WebviewWindow,
    request_id: &str,
    path: String,
    config: &OcrConfig,
    start_message: &str,
) -> Result<DocumentReadResult, String> {
    emit_progress(window, request_id, "ocr-start", start_message);
    emit_progress(window, request_id, "ocr-encode", "正在编码文件并准备请求 GLM-OCR...");

    let data_uri = encode_file_as_data_uri(path).await?;

    emit_progress(window, request_id, "ocr-request", "文件已提交，正在等待 GLM-OCR 返回结果...");

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(OCR_CONNECT_TIMEOUT_SECONDS))
        .timeout(Duration::from_secs(OCR_REQUEST_TIMEOUT_SECONDS))
        .build()
        .map_err(|error| format!("创建 GLM-OCR HTTP 客户端失败：{}", error))?;

    let response = client
        .post(&config.api_url)
        .bearer_auth(&config.api_key)
        .json(&json!({
            "model": config.model,
            "file": data_uri,
        }))
        .send()
        .await
        .map_err(humanize_ocr_request_error)?;

    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        return Err(format!(
            "GLM-OCR 请求失败（HTTP {}）：{}",
            status.as_u16(),
            summarize_http_body(&body),
        ));
    }

    let payload: GlmOcrResponse = response
        .json()
        .await
        .map_err(|error| format!("解析 GLM-OCR 响应失败：{}", error))?;

    let markdown = payload
        .md_results
        .filter(|value| !value.trim().is_empty())
        .or(payload.markdown_result)
        .unwrap_or_default()
        .trim()
        .to_string();

    if markdown.is_empty() {
        return Err("GLM-OCR 未返回可用文本。".to_string());
    }

    emit_progress(window, request_id, "completed", "GLM-OCR 识别完成。");

    Ok(DocumentReadResult {
        markdown,
        used_ocr: true,
        warnings: Vec::new(),
    })
}

async fn encode_file_as_data_uri(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file_path = Path::new(&path);
        let bytes = fs::read(file_path)
            .map_err(|error| format!("读取文件失败：{}", error))?;
        let mime_type = match extension(file_path).as_str() {
            "pdf" => "application/pdf",
            "jpg" | "jpeg" => "image/jpeg",
            "png" => "image/png",
            _ => "application/octet-stream",
        };

        Ok(format!(
            "data:{};base64,{}",
            mime_type,
            STANDARD.encode(bytes),
        ))
    })
    .await
    .map_err(|error| format!("文件编码线程失败：{}", error))?
}

fn humanize_ocr_request_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        return format!(
            "GLM-OCR 请求超时（{} 秒）。请稍后重试，或先拆分较大的扫描文件。",
            OCR_REQUEST_TIMEOUT_SECONDS
        );
    }

    if error.is_connect() {
        return "无法连接到 GLM-OCR 服务，请检查 OCR API 地址和网络连通性。".to_string();
    }

    format!("GLM-OCR 请求失败：{}", error)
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

    let bytes = std::fs::read(&path).map_err(|e| format!("读取文件失败：{e}"))?;
    let doc = lopdf::Document::load_mem(&bytes).map_err(|e| format!("解析 PDF 失败：{e}"))?;
    Ok(doc.get_pages().len() as u32)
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
