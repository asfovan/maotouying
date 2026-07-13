use std::time::Duration;

use reqwest::header::{HeaderValue, AUTHORIZATION, CONTENT_TYPE};
use serde::{Deserialize, Serialize};

const GLM_WEB_SEARCH_URL: &str = "https://open.bigmodel.cn/api/paas/v4/web_search";
const DEFAULT_MAX_RESULTS: u32 = 5;
const HARD_MAX_RESULTS: u32 = 10;
const REQUEST_TIMEOUT_SECS: u64 = 30;

#[derive(Debug, Serialize, Clone)]
pub struct WebSearchHit {
    pub title: String,
    pub url: String,
    pub snippet: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub published_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct WebSearchResult {
    pub query: String,
    pub hits: Vec<WebSearchHit>,
    pub source: String,
}

#[derive(Debug, Deserialize)]
struct GlmSearchResultItem {
    #[serde(default)]
    title: String,
    #[serde(default)]
    content: String,
    #[serde(default)]
    link: String,
    #[serde(default)]
    media: Option<String>,
    #[serde(default)]
    publish_date: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GlmSearchResponse {
    #[serde(default)]
    search_result: Vec<GlmSearchResultItem>,
}

fn clamp_max_results(value: Option<u32>) -> u32 {
    value
        .unwrap_or(DEFAULT_MAX_RESULTS)
        .clamp(1, HARD_MAX_RESULTS)
}

/// 调用智谱 GLM 的网络搜索 Tool API。
///
/// 用户在 LLM 设置里填的 GLM API key 由前端通过 `api_key` 参数传入,
/// 后端只负责 HTTP 调用,不读 Tauri Store(跟 start_llm_stream 设计一致)。
#[tauri::command]
pub async fn glm_web_search(
    api_key: String,
    query: String,
    max_results: Option<u32>,
) -> Result<WebSearchResult, String> {
    let trimmed_query = query.trim().to_string();
    if trimmed_query.is_empty() {
        return Err("query 不能为空".to_string());
    }
    if api_key.trim().is_empty() {
        return Err("MISSING_API_KEY: 未配置 GLM API Key,请在设置 → API Keys 中填入".to_string());
    }

    let count = clamp_max_results(max_results);

    let auth_value = HeaderValue::from_str(&format!("Bearer {}", api_key.trim()))
        .map_err(|e| format!("UPSTREAM_FAILURE: invalid api key header: {}", e))?;

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
        .build()
        .map_err(|e| format!("UPSTREAM_FAILURE: build http client: {}", e))?;

    let payload = serde_json::json!({
        "search_query": trimmed_query,
        "search_engine": "search_std",
        "count": count,
    });

    let response = client
        .post(GLM_WEB_SEARCH_URL)
        .header(AUTHORIZATION, auth_value)
        .header(CONTENT_TYPE, "application/json")
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("UPSTREAM_FAILURE: GLM web_search 请求失败: {}", e))?;

    let status = response.status();
    let body_text = response
        .text()
        .await
        .map_err(|e| format!("UPSTREAM_FAILURE: 读取响应失败: {}", e))?;

    if !status.is_success() {
        return Err(format!(
            "UPSTREAM_FAILURE: GLM web_search HTTP {}: {}",
            status, body_text
        ));
    }

    let parsed: GlmSearchResponse = serde_json::from_str(&body_text)
        .map_err(|e| format!("UPSTREAM_FAILURE: 解析响应失败: {} (body={})", e, body_text))?;

    let hits = parsed
        .search_result
        .into_iter()
        .filter(|item| !item.link.is_empty() && !item.title.is_empty())
        .map(|item| WebSearchHit {
            title: item.title,
            url: item.link,
            snippet: item.content,
            published_at: item.publish_date,
            media: item.media,
        })
        .collect();

    Ok(WebSearchResult {
        query: trimmed_query,
        hits,
        source: "glm".to_string(),
    })
}
