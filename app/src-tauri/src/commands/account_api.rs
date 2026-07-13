use std::collections::HashMap;
use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use serde::{Deserialize, Serialize};

const ACCOUNT_API_BASE_URL: &str = "https://api.zhenguo.ai/api/v1";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountApiRequest {
    method: String,
    path: String,
    #[serde(default)]
    query: HashMap<String, String>,
    #[serde(default)]
    headers: HashMap<String, String>,
    #[serde(default)]
    body: Option<serde_json::Value>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountApiResponse {
    status: u16,
    status_text: String,
    body: String,
}

fn ensure_allowed_path(path: &str) -> Result<(), String> {
    if path.starts_with('/') && !path.contains("://") {
        Ok(())
    } else {
        Err(format!(
            "UNSUPPORTED_FORMAT: Unsupported account API path: {}",
            path
        ))
    }
}

fn build_url(path: &str, query: HashMap<String, String>) -> Result<reqwest::Url, String> {
    ensure_allowed_path(path)?;

    let mut url = reqwest::Url::parse(&format!("{}{}", ACCOUNT_API_BASE_URL, path))
        .map_err(|error| format!("UPSTREAM_FAILURE: Invalid account API URL: {}", error))?;

    for (key, value) in query {
        url.query_pairs_mut().append_pair(&key, &value);
    }

    Ok(url)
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

fn parse_method(method: &str) -> Result<reqwest::Method, String> {
    reqwest::Method::from_bytes(method.as_bytes()).map_err(|error| {
        format!(
            "UPSTREAM_FAILURE: Invalid HTTP method '{}': {}",
            method, error
        )
    })
}

#[tauri::command]
pub async fn account_api_request(request: AccountApiRequest) -> Result<AccountApiResponse, String> {
    let url = build_url(&request.path, request.query)?;
    let method = parse_method(&request.method)?;
    let headers = build_headers(request.headers)?;
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|error| {
            format!(
                "UPSTREAM_FAILURE: Failed to create account API client: {}",
                error
            )
        })?;

    let mut builder = client.request(method, url).headers(headers);
    if let Some(body) = request.body {
        builder = builder.json(&body);
    }

    let response = builder.send().await.map_err(|error| {
        format!(
            "UPSTREAM_FAILURE: Failed to send account API request: {}",
            error
        )
    })?;
    let status = response.status();
    let status_text = status.canonical_reason().unwrap_or("").to_string();
    let body = response.text().await.map_err(|error| {
        format!(
            "UPSTREAM_FAILURE: Failed to read account API response: {}",
            error
        )
    })?;

    Ok(AccountApiResponse {
        status: status.as_u16(),
        status_text,
        body,
    })
}
