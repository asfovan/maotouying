use std::collections::HashMap;
use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use serde::{Deserialize, Serialize};

const ACCOUNT_API_BASE_URL: &str = "https://api.zhenguo.ai/api/v1";
const DEFAULT_TIMEOUT_MS: u64 = 60_000;
const MIN_TIMEOUT_MS: u64 = 100;
const MAX_TIMEOUT_MS: u64 = 120_000;
const MAX_CONNECT_TIMEOUT_MS: u64 = 20_000;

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
    #[serde(default)]
    timeout_ms: Option<u64>,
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

fn resolve_timeout_ms(timeout_ms: Option<u64>) -> Result<u64, String> {
    let timeout_ms = timeout_ms.unwrap_or(DEFAULT_TIMEOUT_MS);
    if !(MIN_TIMEOUT_MS..=MAX_TIMEOUT_MS).contains(&timeout_ms) {
        return Err(format!(
            "UNSUPPORTED_FORMAT: Account API timeout must be between {} and {} ms",
            MIN_TIMEOUT_MS, MAX_TIMEOUT_MS
        ));
    }
    Ok(timeout_ms)
}

#[tauri::command]
pub async fn account_api_request(request: AccountApiRequest) -> Result<AccountApiResponse, String> {
    let timeout_ms = resolve_timeout_ms(request.timeout_ms)?;
    let url = build_url(&request.path, request.query)?;
    let method = parse_method(&request.method)?;
    let headers = build_headers(request.headers)?;
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_millis(
            timeout_ms.min(MAX_CONNECT_TIMEOUT_MS),
        ))
        .timeout(Duration::from_millis(timeout_ms))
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn account_timeout_defaults_and_accepts_profile_timeout() {
        assert_eq!(resolve_timeout_ms(None).unwrap(), DEFAULT_TIMEOUT_MS);
        assert_eq!(resolve_timeout_ms(Some(8_000)).unwrap(), 8_000);
    }

    #[test]
    fn account_timeout_rejects_values_outside_the_safe_range() {
        assert!(resolve_timeout_ms(Some(MIN_TIMEOUT_MS - 1)).is_err());
        assert!(resolve_timeout_ms(Some(MAX_TIMEOUT_MS + 1)).is_err());
    }
}
