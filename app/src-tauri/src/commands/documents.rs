use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};
use tauri::{path::BaseDirectory, AppHandle, Manager, Wry};

use crate::commands::fs::preprocess_file;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LlmConfig {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct DocumentReadResult {
    pub markdown: String,
    pub used_ocr: bool,
}

#[tauri::command]
pub async fn read_document_as_markdown(
    app: AppHandle<Wry>,
    path: String,
    llm_config: Option<LlmConfig>,
) -> Result<DocumentReadResult, String> {
    let file_path = Path::new(&path);
    if !file_path.exists() {
        return Err(format!("文件不存在：{}", path));
    }
    if !file_path.is_file() {
        return Err(format!("路径不是文件：{}", path));
    }

    let ext = extension(file_path);
    let image_input = is_image_extension(&ext);
    let fallback_to_rust = matches!(ext.as_str(), "pdf" | "docx");

    if image_input && llm_config.is_none() {
        return Err("当前未配置可用视觉模型，无法提取图片文本".to_string());
    }

    let script_path = resolve_wrapper_script(&app)?;
    let mut cmd = Command::new("python.exe");
    cmd.arg(&script_path).arg("--file").arg(&path);

    if let Some(cfg) = &llm_config {
        cmd.arg("--base-url")
            .arg(&cfg.base_url)
            .arg("--api-key")
            .arg(&cfg.api_key)
            .arg("--model")
            .arg(&cfg.model);
    }

    let output = match cmd.output() {
        Ok(output) => output,
        Err(error) if fallback_to_rust => {
            return fallback_to_existing_pipeline(path, Some(format!("调用 python.exe 失败：{}", error)));
        }
        Err(error) => return Err(format!("调用 python.exe 失败：{}", error)),
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        if fallback_to_rust {
            return fallback_to_existing_pipeline(path, if stderr.is_empty() { None } else { Some(stderr) });
        }
        return Err(if stderr.is_empty() {
            "文档提取失败".to_string()
        } else {
            stderr
        });
    }

    let result: DocumentReadResult = serde_json::from_slice(&output.stdout).map_err(|error| {
        format!(
            "解析文档提取结果失败：{}",
            error
        )
    })?;

    if result.markdown.trim().is_empty() {
        if fallback_to_rust {
            return fallback_to_existing_pipeline(path, Some("文档提取结果为空，已回退到基础提取".to_string()));
        }
        return Err("图片文本提取结果为空，请检查视觉模型配置".to_string());
    }

    Ok(result)
}

fn resolve_wrapper_script(app: &AppHandle<Wry>) -> Result<PathBuf, String> {
    let bundled = app
        .path()
        .resolve("read_document_as_markdown.py", BaseDirectory::Resource)
        .map_err(|error| format!("定位资源目录失败：{}", error))?;

    if bundled.exists() {
        return Ok(bundled);
    }

    let dev_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../scripts/read_document_as_markdown.py");
    if dev_path.exists() {
        return Ok(dev_path);
    }

    Err("未找到文档预处理脚本 read_document_as_markdown.py".to_string())
}

fn fallback_to_existing_pipeline(
    path: String,
    reason: Option<String>,
) -> Result<DocumentReadResult, String> {
    let reason_for_error = reason.clone();
    let markdown = preprocess_file(path.clone()).map_err(|error| {
        if let Some(reason) = reason {
            format!("{}；回退基础提取也失败：{}", reason, error)
        } else {
            error
        }
    })?;

    if markdown.trim().is_empty() || markdown == "no preprocessing needed" {
        return Err(reason_for_error.unwrap_or_else(|| "文档提取结果为空".to_string()));
    }

    Ok(DocumentReadResult {
        markdown,
        used_ocr: false,
    })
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
