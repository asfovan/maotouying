use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

use reqwest::{
    header::{ACCEPT, AUTHORIZATION},
    redirect::Policy,
    StatusCode,
};
use rmcp::{
    model::CallToolRequestParams,
    transport::{
        common::client_side_sse::NeverRetry,
        streamable_http_client::StreamableHttpClientTransportConfig, StreamableHttpClientTransport,
    },
    ServiceExt,
};
use serde::{Deserialize, Serialize};
use tauri::State;
use tokio::{sync::Semaphore, task::JoinSet};
use tokio_util::sync::CancellationToken;

const PKULAW_MCP_GATEWAY: &str = "https://apim-gateway.pkulaw.com";
const PROBE_TIMEOUT: Duration = Duration::from_secs(20);
const CALL_TIMEOUT: Duration = Duration::from_secs(60);
const CLOSE_TIMEOUT: Duration = Duration::from_secs(1);
const MAX_CONCURRENCY: usize = 3;
const MAX_TOOLS_LIST_BODY_BYTES: usize = 2 * 1024 * 1024;
const MAX_TOOL_ARGUMENT_BYTES: usize = 2 * 1024 * 1024;
const MAX_TOOL_RESULT_BODY_BYTES: usize = 8 * 1024 * 1024;
const MCP_ACCEPT: &str = "application/json, text/event-stream";

#[derive(Clone, Copy)]
struct PkulawMcpServiceSpec {
    id: &'static str,
    display_name: &'static str,
    description: &'static str,
    invoke_path: &'static str,
    doc_url: &'static str,
}

const PKULAW_MCP_SERVICES: [PkulawMcpServiceSpec; 9] = [
    PkulawMcpServiceSpec {
        id: "law-keyword",
        display_name: "检索法律法规-关键词",
        description: "提供法规标题或正文关键词精确匹配检索，返回法规列表等结果",
        invoke_path: "/mcp-law/mcp",
        doc_url: "https://mcp.pkulaw.com/docs?doc=df85f5c9-5bca-43d1-ad55-0a52017db1ae",
    },
    PkulawMcpServiceSpec {
        id: "law-semantic",
        display_name: "检索法律法规-语义",
        description: "提供基于语义理解的法律法规检索，支持按语义查找法规与相关文章",
        invoke_path: "/mcp-law-search-service/mcp",
        doc_url: "https://mcp.pkulaw.com/docs?doc=3836b0ee-676a-43bb-b2a0-89826017910a",
    },
    PkulawMcpServiceSpec {
        id: "case-keyword",
        display_name: "检索司法案例-关键词",
        description: "提供司法案例标题或正文关键词检索，返回匹配案例列表",
        invoke_path: "/mcp-case/mcp",
        doc_url: "https://mcp.pkulaw.com/docs?doc=f61f0d5b-7c5f-4804-8318-72f3be2bd734",
    },
    PkulawMcpServiceSpec {
        id: "case-semantic",
        display_name: "检索司法案例-语义",
        description: "提供司法案例语义检索，支持用自然语言描述查找相关判例",
        invoke_path: "/mcp-case-search-service/mcp",
        doc_url: "https://mcp.pkulaw.com/docs?doc=6c681f58-4f11-4e0c-98ec-cd6252dfe486",
    },
    PkulawMcpServiceSpec {
        id: "case-number",
        display_name: "案号识别与溯源",
        description: "提供法律文本中案号的识别、标准化验证及与法宝案例库的溯源",
        invoke_path: "/case_number_recognition/mcp",
        doc_url: "https://mcp.pkulaw.com/docs?doc=91c88a1c-84d0-4742-bcbf-73e55b307120",
    },
    PkulawMcpServiceSpec {
        id: "law-recognition",
        display_name: "法条识别与溯源",
        description: "从文本中识别法规名称与条款，对齐北大法宝标准库并返回法条全文与来源链接",
        invoke_path: "/law_recognition/mcp",
        doc_url: "https://mcp.pkulaw.com/docs?doc=72b861fe-47e3-4bfc-9bb7-9d948503dd08",
    },
    PkulawMcpServiceSpec {
        id: "fatiao",
        display_name: "精准查找法条-关键词",
        description: "通过法规名称关键词与条号精确查询对应法条的完整内容",
        invoke_path: "/mcp-fatiao/mcp",
        doc_url: "https://mcp.pkulaw.com/docs?doc=8204b7ff-1a08-4f22-91dd-acb99ae58c04",
    },
    PkulawMcpServiceSpec {
        id: "doc-link",
        display_name: "法宝超链",
        description: "为文本智能添加法规超链接，识别法规名称与条款并生成指向北大法宝文档的链接",
        invoke_path: "/add-doc-link/mcp",
        doc_url: "https://mcp.pkulaw.com/docs?doc=21568f2c-db18-4e92-b717-a086e97032e6",
    },
    PkulawMcpServiceSpec {
        id: "citation-validator",
        display_name: "修正生成幻觉-法条",
        description: "分析问答中的法条与司法解释引用，返回权威条文内容及原文引用地址",
        invoke_path: "/pku_citation_validator/mcp",
        doc_url: "https://mcp.pkulaw.com/docs?doc=74407400-ba0d-4bf9-8fe3-0290e9106c40",
    },
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct PkulawMcpToolSpec {
    name: &'static str,
    service_id: &'static str,
}

const PKULAW_MCP_TOOLS: [PkulawMcpToolSpec; 10] = [
    PkulawMcpToolSpec {
        name: "get_law_list",
        service_id: "law-keyword",
    },
    PkulawMcpToolSpec {
        name: "search_article",
        service_id: "law-semantic",
    },
    PkulawMcpToolSpec {
        name: "get_article",
        service_id: "law-semantic",
    },
    PkulawMcpToolSpec {
        name: "get_case_list",
        service_id: "case-keyword",
    },
    PkulawMcpToolSpec {
        name: "search_case",
        service_id: "case-semantic",
    },
    PkulawMcpToolSpec {
        name: "anhao_recognition",
        service_id: "case-number",
    },
    PkulawMcpToolSpec {
        name: "law_recognition",
        service_id: "law-recognition",
    },
    PkulawMcpToolSpec {
        name: "get_law_item_content",
        service_id: "fatiao",
    },
    PkulawMcpToolSpec {
        name: "get_linked_content",
        service_id: "doc-link",
    },
    PkulawMcpToolSpec {
        name: "adjust_provisions",
        service_id: "citation-validator",
    },
];

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PkulawMcpService {
    id: String,
    display_name: String,
    description: String,
    endpoint: String,
    doc_url: String,
}

impl From<PkulawMcpServiceSpec> for PkulawMcpService {
    fn from(service: PkulawMcpServiceSpec) -> Self {
        Self {
            id: service.id.to_string(),
            display_name: service.display_name.to_string(),
            description: service.description.to_string(),
            endpoint: endpoint_url(service.invoke_path),
            doc_url: service.doc_url.to_string(),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PkulawMcpProbeRequest {
    request_id: String,
    access_token: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PkulawMcpCallRequest {
    request_id: String,
    access_token: String,
    tool_name: String,
    arguments: serde_json::Value,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PkulawMcpCallResult {
    request_id: String,
    service_id: String,
    tool_name: String,
    duration_ms: u64,
    data: Option<serde_json::Value>,
    text: Option<String>,
    is_error: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PkulawMcpServiceProbeStatus {
    Success,
    Unauthorized,
    Forbidden,
    NotFound,
    RateLimited,
    Timeout,
    Cancelled,
    NetworkError,
    ProtocolError,
    ServerError,
    Unavailable,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PkulawMcpServiceProbeResult {
    service_id: String,
    status: PkulawMcpServiceProbeStatus,
    endpoint: String,
    tool_count: usize,
    tool_names: Vec<String>,
    message: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PkulawMcpProbeStatus {
    Connected,
    Partial,
    Unauthorized,
    NoAccess,
    NetworkError,
    Timeout,
    RateLimited,
    ProtocolError,
    ServerError,
    Unavailable,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PkulawMcpProbeReport {
    request_id: String,
    status: PkulawMcpProbeStatus,
    duration_ms: u64,
    services: Vec<PkulawMcpServiceProbeResult>,
}

struct ActiveProbe {
    generation: u64,
    cancellation: CancellationToken,
}

#[derive(Default)]
pub struct PkulawMcpProbeState {
    active: Mutex<HashMap<String, ActiveProbe>>,
    next_generation: AtomicU64,
}

impl PkulawMcpProbeState {
    fn begin(&self, request_id: &str) -> Result<(u64, CancellationToken), String> {
        let generation = self.next_generation.fetch_add(1, Ordering::Relaxed) + 1;
        let cancellation = CancellationToken::new();
        let mut active = self
            .active
            .lock()
            .map_err(|_| "PKULAW_PROBE_STATE_POISONED".to_string())?;
        if let Some(existing) = active.insert(
            request_id.to_string(),
            ActiveProbe {
                generation,
                cancellation: cancellation.clone(),
            },
        ) {
            existing.cancellation.cancel();
        }
        Ok((generation, cancellation))
    }

    fn finish(&self, request_id: &str, generation: u64) {
        if let Ok(mut active) = self.active.lock() {
            if active
                .get(request_id)
                .is_some_and(|probe| probe.generation == generation)
            {
                active.remove(request_id);
            }
        }
    }

    fn cancel(&self, request_id: &str) -> Result<(), String> {
        let active = self
            .active
            .lock()
            .map_err(|_| "PKULAW_PROBE_STATE_POISONED".to_string())?;
        if let Some(probe) = active.get(request_id) {
            probe.cancellation.cancel();
        }
        Ok(())
    }
}

struct ActiveCall {
    generation: u64,
    cancellation: CancellationToken,
}

pub struct PkulawMcpCallState {
    active: Mutex<HashMap<String, ActiveCall>>,
    next_generation: AtomicU64,
    semaphore: Semaphore,
}

impl Default for PkulawMcpCallState {
    fn default() -> Self {
        Self {
            active: Mutex::new(HashMap::new()),
            next_generation: AtomicU64::new(0),
            semaphore: Semaphore::new(MAX_CONCURRENCY),
        }
    }
}

impl PkulawMcpCallState {
    fn begin(&self, request_id: &str) -> Result<(u64, CancellationToken), String> {
        let generation = self.next_generation.fetch_add(1, Ordering::Relaxed) + 1;
        let cancellation = CancellationToken::new();
        let mut active = self
            .active
            .lock()
            .map_err(|_| "PKULAW_CALL_STATE_POISONED".to_string())?;
        if let Some(existing) = active.insert(
            request_id.to_string(),
            ActiveCall {
                generation,
                cancellation: cancellation.clone(),
            },
        ) {
            existing.cancellation.cancel();
        }
        Ok((generation, cancellation))
    }

    fn finish(&self, request_id: &str, generation: u64) {
        if let Ok(mut active) = self.active.lock() {
            if active
                .get(request_id)
                .is_some_and(|call| call.generation == generation)
            {
                active.remove(request_id);
            }
        }
    }

    fn cancel(&self, request_id: &str) -> Result<(), String> {
        let active = self
            .active
            .lock()
            .map_err(|_| "PKULAW_CALL_STATE_POISONED".to_string())?;
        if let Some(call) = active.get(request_id) {
            call.cancellation.cancel();
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CallFailureKind {
    Unauthorized,
    Forbidden,
    NotFound,
    RateLimited,
    Timeout,
    Cancelled,
    NetworkError,
    ProtocolError,
    ServerError,
    ResponseTooLarge,
    Unavailable,
}

#[derive(Debug)]
struct CallFailure {
    kind: CallFailureKind,
}

#[derive(Debug)]
struct NormalizedToolResult {
    data: Option<serde_json::Value>,
    text: Option<String>,
    is_error: bool,
}

#[derive(Debug)]
struct ProbeFailure {
    status: PkulawMcpServiceProbeStatus,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ProbeMode {
    Standard,
    OfficialStatelessToolsList,
}

#[derive(Debug)]
struct ProbeSuccess {
    tool_names: Vec<String>,
    mode: ProbeMode,
}

#[tauri::command]
pub fn list_pkulaw_mcp_services() -> Vec<PkulawMcpService> {
    PKULAW_MCP_SERVICES
        .iter()
        .copied()
        .map(PkulawMcpService::from)
        .collect()
}

#[tauri::command]
pub async fn probe_pkulaw_mcp(
    request: PkulawMcpProbeRequest,
    state: State<'_, PkulawMcpProbeState>,
) -> Result<PkulawMcpProbeReport, String> {
    validate_request_id(&request.request_id)?;
    let authorization = normalize_authorization(&request.access_token)?;
    let (generation, cancellation) = state.begin(&request.request_id)?;
    let started_at = Instant::now();
    let semaphore = Arc::new(Semaphore::new(MAX_CONCURRENCY));
    let mut tasks = JoinSet::new();

    for (index, service) in PKULAW_MCP_SERVICES.iter().copied().enumerate() {
        let authorization = authorization.clone();
        let cancellation = cancellation.clone();
        let semaphore = semaphore.clone();
        tasks.spawn(async move {
            let result = tokio::select! {
                _ = cancellation.cancelled() => cancelled_result(service),
                permit = semaphore.acquire_owned() => {
                    match permit {
                        Ok(_permit) => probe_service(service, &authorization, &cancellation).await,
                        Err(_) => unavailable_result(service),
                    }
                }
            };
            (index, result)
        });
    }

    let mut ordered_results: Vec<Option<PkulawMcpServiceProbeResult>> =
        vec![None; PKULAW_MCP_SERVICES.len()];
    while let Some(joined) = tasks.join_next().await {
        if let Ok((index, result)) = joined {
            ordered_results[index] = Some(result);
        }
    }

    let services = ordered_results
        .into_iter()
        .enumerate()
        .map(|(index, result)| {
            result.unwrap_or_else(|| unavailable_result(PKULAW_MCP_SERVICES[index]))
        })
        .collect::<Vec<_>>();
    let status = aggregate_probe_status(&services);
    state.finish(&request.request_id, generation);

    Ok(PkulawMcpProbeReport {
        request_id: request.request_id,
        status,
        duration_ms: started_at.elapsed().as_millis().min(u64::MAX as u128) as u64,
        services,
    })
}

#[tauri::command]
pub fn cancel_pkulaw_mcp_probe(
    request_id: String,
    state: State<'_, PkulawMcpProbeState>,
) -> Result<(), String> {
    validate_request_id(&request_id)?;
    state.cancel(&request_id)
}

#[tauri::command]
pub async fn call_pkulaw_mcp_tool(
    request: PkulawMcpCallRequest,
    state: State<'_, PkulawMcpCallState>,
) -> Result<PkulawMcpCallResult, String> {
    validate_request_id(&request.request_id)?;
    let authorization = normalize_authorization(&request.access_token)?;
    let tool = find_tool_spec(&request.tool_name)
        .ok_or_else(|| "UNKNOWN_PKULAW_TOOL: 不支持的北大法宝工具".to_string())?;
    let service = find_service_spec(tool.service_id)
        .ok_or_else(|| "UNKNOWN_PKULAW_SERVICE: 北大法宝服务映射不存在".to_string())?;
    let arguments = request
        .arguments
        .as_object()
        .cloned()
        .ok_or_else(|| "INVALID_PKULAW_TOOL_ARGUMENTS: 工具参数必须是对象".to_string())?;
    let argument_bytes = serde_json::to_vec(&arguments)
        .map_err(|_| "INVALID_PKULAW_TOOL_ARGUMENTS: 工具参数无法序列化".to_string())?;
    if argument_bytes.len() > MAX_TOOL_ARGUMENT_BYTES {
        return Err("PKULAW_TOOL_ARGUMENTS_TOO_LARGE: 工具参数超过 2 MiB".to_string());
    }

    let (generation, cancellation) = state.begin(&request.request_id)?;
    let started_at = Instant::now();
    let result = tokio::select! {
        biased;
        _ = cancellation.cancelled() => Err(CallFailure { kind: CallFailureKind::Cancelled }),
        permit = state.semaphore.acquire() => {
            match permit {
                Ok(_permit) => {
                    match tokio::time::timeout(
                        CALL_TIMEOUT,
                        call_service_tool(service, tool, &authorization, arguments, &cancellation),
                    ).await {
                        Ok(result) => result,
                        Err(_) => Err(CallFailure { kind: CallFailureKind::Timeout }),
                    }
                }
                Err(_) => Err(CallFailure { kind: CallFailureKind::Unavailable }),
            }
        }
    };
    state.finish(&request.request_id, generation);

    match result {
        Ok(result) => Ok(PkulawMcpCallResult {
            request_id: request.request_id,
            service_id: service.id.to_string(),
            tool_name: tool.name.to_string(),
            duration_ms: started_at.elapsed().as_millis().min(u64::MAX as u128) as u64,
            data: result.data,
            text: result.text,
            is_error: result.is_error,
        }),
        Err(failure) => Err(call_failure_message(failure.kind).to_string()),
    }
}

#[tauri::command]
pub fn cancel_pkulaw_mcp_call(
    request_id: String,
    state: State<'_, PkulawMcpCallState>,
) -> Result<(), String> {
    validate_request_id(&request_id)?;
    state.cancel(&request_id)
}

fn find_tool_spec(name: &str) -> Option<PkulawMcpToolSpec> {
    PKULAW_MCP_TOOLS
        .iter()
        .copied()
        .find(|tool| tool.name == name)
}

fn find_service_spec(id: &str) -> Option<PkulawMcpServiceSpec> {
    PKULAW_MCP_SERVICES
        .iter()
        .copied()
        .find(|service| service.id == id)
}

async fn call_service_tool(
    service: PkulawMcpServiceSpec,
    tool: PkulawMcpToolSpec,
    authorization: &str,
    arguments: serde_json::Map<String, serde_json::Value>,
    cancellation: &CancellationToken,
) -> Result<NormalizedToolResult, CallFailure> {
    let primary_endpoint = endpoint_url(service.invoke_path);
    match call_tool_endpoint(
        &primary_endpoint,
        tool,
        authorization,
        arguments.clone(),
        cancellation,
    )
    .await
    {
        Ok(result) => Ok(result),
        Err(failure) if should_try_base_call_endpoint(failure.kind) => {
            let base_path = service
                .invoke_path
                .strip_suffix("/mcp")
                .unwrap_or(service.invoke_path);
            let base_endpoint = endpoint_url(base_path);
            call_tool_endpoint(&base_endpoint, tool, authorization, arguments, cancellation).await
        }
        Err(failure) => Err(failure),
    }
}

async fn call_tool_endpoint(
    endpoint: &str,
    tool: PkulawMcpToolSpec,
    authorization: &str,
    arguments: serde_json::Map<String, serde_json::Value>,
    cancellation: &CancellationToken,
) -> Result<NormalizedToolResult, CallFailure> {
    match call_stateless_tool(
        endpoint,
        tool,
        authorization,
        arguments.clone(),
        cancellation,
    )
    .await
    {
        Ok(result) => Ok(result),
        Err(failure) if failure.kind == CallFailureKind::ProtocolError => {
            call_standard_tool(endpoint, tool, authorization, arguments, cancellation).await
        }
        Err(failure) => Err(failure),
    }
}

async fn call_stateless_tool(
    endpoint: &str,
    tool: PkulawMcpToolSpec,
    authorization: &str,
    arguments: serde_json::Map<String, serde_json::Value>,
    cancellation: &CancellationToken,
) -> Result<NormalizedToolResult, CallFailure> {
    let client = reqwest::Client::builder()
        .redirect(Policy::none())
        .build()
        .map_err(|_| CallFailure {
            kind: CallFailureKind::Unavailable,
        })?;

    let tools_response = tokio::select! {
        biased;
        _ = cancellation.cancelled() => return Err(CallFailure { kind: CallFailureKind::Cancelled }),
        response = client
            .post(endpoint)
            .header(AUTHORIZATION, authorization)
            .header(ACCEPT, MCP_ACCEPT)
            .json(&serde_json::json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/list",
                "params": {},
            }))
            .send() => response.map_err(|error| CallFailure {
                kind: classify_reqwest_call_error(&error),
            })?,
    };
    let tools_body = read_limited_response(tools_response, MAX_TOOLS_LIST_BODY_BYTES).await?;
    let tools_document = parse_jsonrpc_document(&tools_body)?;
    let tools = tools_document
        .get("result")
        .and_then(|result| result.get("tools"))
        .and_then(serde_json::Value::as_array)
        .ok_or(CallFailure {
            kind: CallFailureKind::ProtocolError,
        })?;
    let tool_document = tools
        .iter()
        .find(|candidate| {
            candidate.get("name").and_then(serde_json::Value::as_str) == Some(tool.name)
        })
        .ok_or(CallFailure {
            kind: CallFailureKind::ProtocolError,
        })?;
    let adapted_arguments = adapt_tool_arguments(tool.name, arguments, tool_document);

    let call_response = tokio::select! {
        biased;
        _ = cancellation.cancelled() => return Err(CallFailure { kind: CallFailureKind::Cancelled }),
        response = client
            .post(endpoint)
            .header(AUTHORIZATION, authorization)
            .header(ACCEPT, MCP_ACCEPT)
            .json(&serde_json::json!({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {
                    "name": tool.name,
                    "arguments": adapted_arguments,
                    "_meta": { "progressToken": 1 },
                },
            }))
            .send() => response.map_err(|error| CallFailure {
                kind: classify_reqwest_call_error(&error),
            })?,
    };
    let call_body = read_limited_response(call_response, MAX_TOOL_RESULT_BODY_BYTES).await?;
    let call_document = parse_jsonrpc_document(&call_body)?;
    if let Some(error) = call_document.get("error") {
        let detail = error
            .get("message")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("MCP protocol error");
        return Err(CallFailure {
            kind: map_probe_status_to_call(classify_probe_error(detail)),
        });
    }
    let result = call_document.get("result").ok_or(CallFailure {
        kind: CallFailureKind::ProtocolError,
    })?;
    normalize_tool_result(result)
}

async fn call_standard_tool(
    endpoint: &str,
    tool: PkulawMcpToolSpec,
    authorization: &str,
    arguments: serde_json::Map<String, serde_json::Value>,
    cancellation: &CancellationToken,
) -> Result<NormalizedToolResult, CallFailure> {
    let access_token = authorization.strip_prefix("Bearer ").ok_or(CallFailure {
        kind: CallFailureKind::ProtocolError,
    })?;
    let mut config = StreamableHttpClientTransportConfig::with_uri(endpoint.to_string())
        .auth_header(access_token.to_string())
        .reinit_on_expired_session(false);
    config.retry_config = Arc::new(NeverRetry::default());
    let transport = StreamableHttpClientTransport::from_config(config);
    let mut client = tokio::select! {
        biased;
        _ = cancellation.cancelled() => return Err(CallFailure { kind: CallFailureKind::Cancelled }),
        client = ().serve(transport) => client.map_err(|error| CallFailure {
            kind: map_probe_status_to_call(classify_probe_error(&error.to_string())),
        })?,
    };

    let tools = tokio::select! {
        biased;
        _ = cancellation.cancelled() => {
            let _ = client.close_with_timeout(CLOSE_TIMEOUT).await;
            return Err(CallFailure { kind: CallFailureKind::Cancelled });
        }
        tools = client.peer().list_all_tools() => tools.map_err(|error| CallFailure {
            kind: map_probe_status_to_call(classify_probe_error(&error.to_string())),
        })?,
    };
    let tool_document = tools
        .iter()
        .find(|candidate| candidate.name.as_ref() == tool.name)
        .and_then(|candidate| serde_json::to_value(candidate).ok())
        .ok_or(CallFailure {
            kind: CallFailureKind::ProtocolError,
        })?;
    let adapted_arguments = adapt_tool_arguments(tool.name, arguments, &tool_document);
    let result = tokio::select! {
        biased;
        _ = cancellation.cancelled() => {
            let _ = client.close_with_timeout(CLOSE_TIMEOUT).await;
            return Err(CallFailure { kind: CallFailureKind::Cancelled });
        }
        result = client.peer().call_tool(
            CallToolRequestParams::new(tool.name).with_arguments(adapted_arguments)
        ) => result.map_err(|error| CallFailure {
            kind: map_probe_status_to_call(classify_probe_error(&error.to_string())),
        })?,
    };
    let _ = client.close_with_timeout(CLOSE_TIMEOUT).await;
    let serialized = serde_json::to_value(result).map_err(|_| CallFailure {
        kind: CallFailureKind::ProtocolError,
    })?;
    if serde_json::to_vec(&serialized)
        .map_err(|_| CallFailure {
            kind: CallFailureKind::ProtocolError,
        })?
        .len()
        > MAX_TOOL_RESULT_BODY_BYTES
    {
        return Err(CallFailure {
            kind: CallFailureKind::ResponseTooLarge,
        });
    }
    normalize_tool_result(&serialized)
}

async fn read_limited_response(
    mut response: reqwest::Response,
    max_bytes: usize,
) -> Result<String, CallFailure> {
    let status = response.status();
    if !status.is_success() {
        return Err(CallFailure {
            kind: classify_http_call_status(status),
        });
    }
    if response
        .content_length()
        .is_some_and(|length| length > max_bytes as u64)
    {
        return Err(CallFailure {
            kind: CallFailureKind::ResponseTooLarge,
        });
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| CallFailure {
        kind: classify_reqwest_call_error(&error),
    })? {
        if bytes.len().saturating_add(chunk.len()) > max_bytes {
            return Err(CallFailure {
                kind: CallFailureKind::ResponseTooLarge,
            });
        }
        bytes.extend_from_slice(&chunk);
    }
    String::from_utf8(bytes).map_err(|_| CallFailure {
        kind: CallFailureKind::ProtocolError,
    })
}

fn parse_jsonrpc_document(body: &str) -> Result<serde_json::Value, CallFailure> {
    if let Ok(document) = serde_json::from_str::<serde_json::Value>(body) {
        return Ok(document);
    }
    body.lines()
        .filter_map(|line| line.strip_prefix("data:"))
        .filter_map(|data| serde_json::from_str::<serde_json::Value>(data.trim()).ok())
        .find(|document| document.get("result").is_some() || document.get("error").is_some())
        .ok_or(CallFailure {
            kind: CallFailureKind::ProtocolError,
        })
}

fn normalize_tool_result(result: &serde_json::Value) -> Result<NormalizedToolResult, CallFailure> {
    let is_error = result
        .get("isError")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false);
    let structured = result.get("structuredContent").cloned();

    let texts = result
        .get("content")
        .and_then(serde_json::Value::as_array)
        .map(|content| {
            content
                .iter()
                .filter_map(|block| {
                    if block.get("type").and_then(serde_json::Value::as_str) == Some("text") {
                        block
                            .get("text")
                            .and_then(serde_json::Value::as_str)
                            .map(str::to_string)
                    } else {
                        None
                    }
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let text = texts.join("\n").trim().to_string();
    if !text.is_empty() {
        if structured.is_some() {
            return Ok(NormalizedToolResult {
                data: structured,
                text: Some(text),
                is_error,
            });
        }
        if let Ok(data) = serde_json::from_str::<serde_json::Value>(&text) {
            return Ok(NormalizedToolResult {
                data: Some(data),
                text: None,
                is_error,
            });
        }
        return Ok(NormalizedToolResult {
            data: None,
            text: Some(text),
            is_error,
        });
    }
    if let Some(structured) = structured {
        return Ok(NormalizedToolResult {
            data: Some(structured),
            text: None,
            is_error,
        });
    }
    if result.is_object() {
        return Ok(NormalizedToolResult {
            data: Some(result.clone()),
            text: None,
            is_error,
        });
    }
    Err(CallFailure {
        kind: CallFailureKind::ProtocolError,
    })
}

fn adapt_tool_arguments(
    tool_name: &str,
    arguments: serde_json::Map<String, serde_json::Value>,
    tool_document: &serde_json::Value,
) -> serde_json::Map<String, serde_json::Value> {
    let schema = tool_document
        .get("inputSchema")
        .or_else(|| tool_document.get("input_schema"));
    let Some(schema) = schema else {
        return arguments;
    };
    let properties = schema
        .get("properties")
        .and_then(serde_json::Value::as_object);
    let Some(properties) = properties else {
        return arguments;
    };

    if let Some(param_schema) = properties.get("param") {
        let payload = unwrap_canonical_arguments(tool_name, arguments);
        let mut wrapped = serde_json::Map::new();
        wrapped.insert(
            "param".to_string(),
            serde_json::Value::Object(adapt_object_keys(payload, param_schema)),
        );
        return wrapped;
    }
    if let Some(law_input_schema) = properties.get("lawInput") {
        let payload = unwrap_named_object(arguments, "lawInput");
        let mut wrapped = serde_json::Map::new();
        wrapped.insert(
            "lawInput".to_string(),
            serde_json::Value::Object(adapt_object_keys(payload, law_input_schema)),
        );
        return wrapped;
    }
    if let Some(case_input_schema) = properties.get("caseInput") {
        let payload = unwrap_named_object(arguments, "caseInput");
        let mut wrapped = serde_json::Map::new();
        wrapped.insert(
            "caseInput".to_string(),
            serde_json::Value::Object(adapt_object_keys(payload, case_input_schema)),
        );
        return wrapped;
    }

    let payload = unwrap_canonical_arguments(tool_name, arguments);
    adapt_object_keys(payload, schema)
}

fn unwrap_canonical_arguments(
    tool_name: &str,
    arguments: serde_json::Map<String, serde_json::Value>,
) -> serde_json::Map<String, serde_json::Value> {
    match tool_name {
        "get_law_list" => unwrap_named_object(arguments, "lawInput"),
        "get_case_list" => unwrap_named_object(arguments, "caseInput"),
        _ => arguments,
    }
}

fn unwrap_named_object(
    mut arguments: serde_json::Map<String, serde_json::Value>,
    name: &str,
) -> serde_json::Map<String, serde_json::Value> {
    match arguments.remove(name) {
        Some(serde_json::Value::Object(inner)) => inner,
        _ => arguments,
    }
}

fn adapt_object_keys(
    input: serde_json::Map<String, serde_json::Value>,
    schema: &serde_json::Value,
) -> serde_json::Map<String, serde_json::Value> {
    let Some(properties) = schema
        .get("properties")
        .and_then(serde_json::Value::as_object)
    else {
        return input;
    };
    if properties.is_empty() {
        return input;
    }
    let property_names = properties.keys().cloned().collect::<Vec<_>>();
    input
        .into_iter()
        .filter_map(|(key, value)| {
            let target = if properties.contains_key(&key) {
                Some(key)
            } else {
                property_names
                    .iter()
                    .find(|candidate| candidate.eq_ignore_ascii_case(&key))
                    .cloned()
            }?;
            Some((target, value))
        })
        .collect()
}

fn should_try_base_call_endpoint(kind: CallFailureKind) -> bool {
    matches!(
        kind,
        CallFailureKind::NotFound
            | CallFailureKind::ProtocolError
            | CallFailureKind::ServerError
            | CallFailureKind::Unavailable
    )
}

fn classify_reqwest_call_error(error: &reqwest::Error) -> CallFailureKind {
    if error.is_timeout() {
        CallFailureKind::Timeout
    } else if let Some(status) = error.status() {
        classify_http_call_status(status)
    } else if error.is_connect() || error.is_request() {
        CallFailureKind::NetworkError
    } else {
        CallFailureKind::Unavailable
    }
}

fn classify_http_call_status(status: StatusCode) -> CallFailureKind {
    match status.as_u16() {
        401 => CallFailureKind::Unauthorized,
        403 => CallFailureKind::Forbidden,
        404 | 405 => CallFailureKind::NotFound,
        429 => CallFailureKind::RateLimited,
        400 | 406 | 415 | 422 => CallFailureKind::ProtocolError,
        500..=599 => CallFailureKind::ServerError,
        _ => CallFailureKind::Unavailable,
    }
}

fn map_probe_status_to_call(status: PkulawMcpServiceProbeStatus) -> CallFailureKind {
    match status {
        PkulawMcpServiceProbeStatus::Unauthorized => CallFailureKind::Unauthorized,
        PkulawMcpServiceProbeStatus::Forbidden => CallFailureKind::Forbidden,
        PkulawMcpServiceProbeStatus::NotFound => CallFailureKind::NotFound,
        PkulawMcpServiceProbeStatus::RateLimited => CallFailureKind::RateLimited,
        PkulawMcpServiceProbeStatus::Timeout => CallFailureKind::Timeout,
        PkulawMcpServiceProbeStatus::Cancelled => CallFailureKind::Cancelled,
        PkulawMcpServiceProbeStatus::NetworkError => CallFailureKind::NetworkError,
        PkulawMcpServiceProbeStatus::ProtocolError => CallFailureKind::ProtocolError,
        PkulawMcpServiceProbeStatus::ServerError => CallFailureKind::ServerError,
        PkulawMcpServiceProbeStatus::Success | PkulawMcpServiceProbeStatus::Unavailable => {
            CallFailureKind::Unavailable
        }
    }
}

fn call_failure_message(kind: CallFailureKind) -> &'static str {
    match kind {
        CallFailureKind::Unauthorized => "PKULAW_UNAUTHORIZED: Token 无效或已过期",
        CallFailureKind::Forbidden => "PKULAW_FORBIDDEN: 当前账号未开通该服务或服务已过期",
        CallFailureKind::NotFound => "PKULAW_NOT_FOUND: 北大法宝服务端点不可用",
        CallFailureKind::RateLimited => "PKULAW_RATE_LIMITED: 服务暂时限流，请稍后再试",
        CallFailureKind::Timeout => "PKULAW_TIMEOUT: 北大法宝工具调用超时",
        CallFailureKind::Cancelled => "PKULAW_CANCELLED: 操作已取消",
        CallFailureKind::NetworkError => "PKULAW_NETWORK_ERROR: 无法连接北大法宝服务",
        CallFailureKind::ProtocolError => "PKULAW_PROTOCOL_ERROR: MCP 协议或工具参数不兼容",
        CallFailureKind::ServerError => "PKULAW_SERVER_ERROR: 北大法宝网关返回服务器错误",
        CallFailureKind::ResponseTooLarge => "PKULAW_RESPONSE_TOO_LARGE: 北大法宝响应超过 8 MiB",
        CallFailureKind::Unavailable => "PKULAW_UNAVAILABLE: 北大法宝服务暂不可用",
    }
}

async fn probe_service(
    service: PkulawMcpServiceSpec,
    authorization: &str,
    cancellation: &CancellationToken,
) -> PkulawMcpServiceProbeResult {
    let primary_endpoint = endpoint_url(service.invoke_path);
    let probe = async {
        match probe_endpoint(&primary_endpoint, authorization).await {
            Ok(success) => success_result(service, primary_endpoint.clone(), success),
            Err(primary_failure) if should_try_base_endpoint(primary_failure.status) => {
                let base_path = service
                    .invoke_path
                    .strip_suffix("/mcp")
                    .unwrap_or(service.invoke_path);
                let base_endpoint = endpoint_url(base_path);
                match probe_endpoint(&base_endpoint, authorization).await {
                    Ok(success) => success_result(service, base_endpoint, success),
                    Err(failure) => failure_result(service, base_endpoint, failure.status),
                }
            }
            Err(failure) => failure_result(service, primary_endpoint.clone(), failure.status),
        }
    };

    tokio::select! {
        biased;
        _ = cancellation.cancelled() => cancelled_result(service),
        result = tokio::time::timeout(PROBE_TIMEOUT, probe) => {
            match result {
                Ok(result) => result,
                Err(_) => failure_result(service, primary_endpoint, PkulawMcpServiceProbeStatus::Timeout),
            }
        }
    }
}

async fn probe_endpoint(endpoint: &str, authorization: &str) -> Result<ProbeSuccess, ProbeFailure> {
    match probe_official_stateless_tools_list(endpoint, authorization).await {
        Ok(success) => Ok(success),
        Err(failure) if should_try_standard_handshake(failure.status) => {
            probe_standard_endpoint(endpoint, authorization).await
        }
        Err(failure) => Err(failure),
    }
}

async fn probe_standard_endpoint(
    endpoint: &str,
    authorization: &str,
) -> Result<ProbeSuccess, ProbeFailure> {
    let access_token = authorization.strip_prefix("Bearer ").ok_or(ProbeFailure {
        status: PkulawMcpServiceProbeStatus::ProtocolError,
    })?;
    let mut config = StreamableHttpClientTransportConfig::with_uri(endpoint.to_string())
        .auth_header(access_token.to_string())
        .reinit_on_expired_session(false);
    config.retry_config = Arc::new(NeverRetry::default());

    let transport = StreamableHttpClientTransport::from_config(config);
    let mut client = ().serve(transport).await.map_err(|error| ProbeFailure {
        status: classify_probe_error(&error.to_string()),
    })?;
    let tools = client
        .peer()
        .list_all_tools()
        .await
        .map_err(|error| ProbeFailure {
            status: classify_probe_error(&error.to_string()),
        })?;
    let tool_names = tools
        .iter()
        .map(|tool| tool.name.to_string())
        .collect::<Vec<_>>();
    let _ = client.close_with_timeout(CLOSE_TIMEOUT).await;
    Ok(ProbeSuccess {
        tool_names,
        mode: ProbeMode::Standard,
    })
}

async fn probe_official_stateless_tools_list(
    endpoint: &str,
    authorization: &str,
) -> Result<ProbeSuccess, ProbeFailure> {
    let client = reqwest::Client::builder()
        .redirect(Policy::none())
        .build()
        .map_err(|_| ProbeFailure {
            status: PkulawMcpServiceProbeStatus::Unavailable,
        })?;
    let response = client
        .post(endpoint)
        .header(AUTHORIZATION, authorization)
        .header(ACCEPT, MCP_ACCEPT)
        .json(&serde_json::json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/list",
            "params": {},
        }))
        .send()
        .await
        .map_err(|error| ProbeFailure {
            status: classify_reqwest_error(&error),
        })?;

    let status = response.status();
    if !status.is_success() {
        return Err(ProbeFailure {
            status: classify_http_status(status),
        });
    }
    if response
        .content_length()
        .is_some_and(|length| length > MAX_TOOLS_LIST_BODY_BYTES as u64)
    {
        return Err(ProbeFailure {
            status: PkulawMcpServiceProbeStatus::ProtocolError,
        });
    }
    let body = response.bytes().await.map_err(|error| ProbeFailure {
        status: classify_reqwest_error(&error),
    })?;
    if body.len() > MAX_TOOLS_LIST_BODY_BYTES {
        return Err(ProbeFailure {
            status: PkulawMcpServiceProbeStatus::ProtocolError,
        });
    }
    let body = std::str::from_utf8(&body).map_err(|_| ProbeFailure {
        status: PkulawMcpServiceProbeStatus::ProtocolError,
    })?;
    let tool_names = parse_tools_list_response(body)?;
    Ok(ProbeSuccess {
        tool_names,
        mode: ProbeMode::OfficialStatelessToolsList,
    })
}

fn parse_tools_list_response(body: &str) -> Result<Vec<String>, ProbeFailure> {
    let response = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .or_else(|| {
            body.lines().find_map(|line| {
                line.strip_prefix("data:")
                    .and_then(|data| serde_json::from_str::<serde_json::Value>(data.trim()).ok())
            })
        })
        .ok_or(ProbeFailure {
            status: PkulawMcpServiceProbeStatus::ProtocolError,
        })?;

    if let Some(error) = response.get("error") {
        let status = error
            .get("message")
            .and_then(serde_json::Value::as_str)
            .map(classify_probe_error)
            .filter(|status| *status != PkulawMcpServiceProbeStatus::Unavailable)
            .unwrap_or(PkulawMcpServiceProbeStatus::ProtocolError);
        return Err(ProbeFailure { status });
    }

    let tools = response
        .get("result")
        .and_then(|result| result.get("tools"))
        .and_then(serde_json::Value::as_array)
        .ok_or(ProbeFailure {
            status: PkulawMcpServiceProbeStatus::ProtocolError,
        })?;
    let mut tool_names = Vec::with_capacity(tools.len());
    for tool in tools {
        let name = tool
            .get("name")
            .and_then(serde_json::Value::as_str)
            .filter(|name| !name.is_empty())
            .ok_or(ProbeFailure {
                status: PkulawMcpServiceProbeStatus::ProtocolError,
            })?;
        tool_names.push(name.to_string());
    }
    Ok(tool_names)
}

fn endpoint_url(path: &str) -> String {
    format!("{PKULAW_MCP_GATEWAY}{path}")
}

fn validate_request_id(request_id: &str) -> Result<(), String> {
    let valid = (1..=128).contains(&request_id.len())
        && request_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'));
    if valid {
        Ok(())
    } else {
        Err("INVALID_PKULAW_PROBE_REQUEST: requestId 不合法".to_string())
    }
}

fn normalize_authorization(value: &str) -> Result<String, String> {
    let trimmed = strip_wrapping_quotes(value.trim());
    if trimmed.chars().any(char::is_control) {
        return Err("INVALID_PKULAW_ACCESS_TOKEN: Access Token 格式不合法".to_string());
    }
    if trimmed.is_empty() {
        return Err("MISSING_PKULAW_ACCESS_TOKEN: 请先填写北大法宝 Access Token".to_string());
    }
    if trimmed.eq_ignore_ascii_case("bearer") {
        return Err("INVALID_PKULAW_ACCESS_TOKEN: Access Token 格式不合法".to_string());
    }
    let token = trimmed
        .get(..7)
        .filter(|prefix| prefix.eq_ignore_ascii_case("bearer "))
        .and_then(|_| trimmed.get(7..))
        .unwrap_or(trimmed)
        .trim();
    if token.is_empty() {
        return Err("INVALID_PKULAW_ACCESS_TOKEN: Access Token 格式不合法".to_string());
    }
    if token.len() + "Bearer ".len() > 8192 || !token.bytes().all(|byte| byte.is_ascii_graphic()) {
        return Err("INVALID_PKULAW_ACCESS_TOKEN: Access Token 格式不合法".to_string());
    }
    Ok(format!("Bearer {token}"))
}

fn strip_wrapping_quotes(value: &str) -> &str {
    const QUOTE_PAIRS: [(char, char); 4] = [('\'', '\''), ('"', '"'), ('‘', '’'), ('“', '”')];
    for (open, close) in QUOTE_PAIRS {
        if let Some(inner) = value
            .strip_prefix(open)
            .and_then(|rest| rest.strip_suffix(close))
        {
            return inner.trim();
        }
    }
    value
}

fn classify_probe_error(detail: &str) -> PkulawMcpServiceProbeStatus {
    let normalized = detail.to_ascii_lowercase();
    if contains_http_status(&normalized, 401) || normalized.contains("auth required") {
        PkulawMcpServiceProbeStatus::Unauthorized
    } else if contains_http_status(&normalized, 403) || normalized.contains("insufficient scope") {
        PkulawMcpServiceProbeStatus::Forbidden
    } else if normalized.contains("unauthorized")
        || normalized.contains("authentication failed")
        || normalized.contains("认证失败")
        || normalized.contains("未授权")
    {
        PkulawMcpServiceProbeStatus::Unauthorized
    } else if normalized.contains("forbidden") || normalized.contains("禁止访问") {
        PkulawMcpServiceProbeStatus::Forbidden
    } else if contains_http_status(&normalized, 404) || contains_http_status(&normalized, 405) {
        PkulawMcpServiceProbeStatus::NotFound
    } else if contains_http_status(&normalized, 429) {
        PkulawMcpServiceProbeStatus::RateLimited
    } else if [400, 406, 415, 422]
        .into_iter()
        .any(|status| contains_http_status(&normalized, status))
    {
        PkulawMcpServiceProbeStatus::ProtocolError
    } else if (500..=599).any(|status| contains_http_status(&normalized, status)) {
        PkulawMcpServiceProbeStatus::ServerError
    } else if normalized.contains("timed out") || normalized.contains("timeout") {
        PkulawMcpServiceProbeStatus::Timeout
    } else if normalized.contains("cancelled") || normalized.contains("canceled") {
        PkulawMcpServiceProbeStatus::Cancelled
    } else if normalized.contains("json-rpc")
        || normalized.contains("mcp error")
        || normalized.contains("expect initialized")
        || normalized.contains("connection closed")
        || normalized.contains("transport closed")
        || normalized.contains("unexpected response")
        || normalized.contains("content type")
        || normalized.contains("deserialize")
    {
        PkulawMcpServiceProbeStatus::ProtocolError
    } else if normalized.contains("client error")
        || normalized.contains("connection")
        || normalized.contains("dns")
    {
        PkulawMcpServiceProbeStatus::NetworkError
    } else {
        PkulawMcpServiceProbeStatus::Unavailable
    }
}

fn classify_reqwest_error(error: &reqwest::Error) -> PkulawMcpServiceProbeStatus {
    if error.is_timeout() {
        PkulawMcpServiceProbeStatus::Timeout
    } else if let Some(status) = error.status() {
        classify_http_status(status)
    } else if error.is_connect() || error.is_request() {
        PkulawMcpServiceProbeStatus::NetworkError
    } else {
        PkulawMcpServiceProbeStatus::Unavailable
    }
}

fn classify_http_status(status: StatusCode) -> PkulawMcpServiceProbeStatus {
    match status.as_u16() {
        401 => PkulawMcpServiceProbeStatus::Unauthorized,
        403 => PkulawMcpServiceProbeStatus::Forbidden,
        404 | 405 => PkulawMcpServiceProbeStatus::NotFound,
        429 => PkulawMcpServiceProbeStatus::RateLimited,
        400 | 406 | 415 | 422 => PkulawMcpServiceProbeStatus::ProtocolError,
        500..=599 => PkulawMcpServiceProbeStatus::ServerError,
        _ => PkulawMcpServiceProbeStatus::Unavailable,
    }
}

fn contains_http_status(detail: &str, status: u16) -> bool {
    let status = status.to_string();
    detail.contains(&format!("http {status}"))
        || detail.contains(&format!("status code {status}"))
        || detail.contains(&format!("status: {status}"))
}

fn should_try_base_endpoint(status: PkulawMcpServiceProbeStatus) -> bool {
    matches!(
        status,
        PkulawMcpServiceProbeStatus::NotFound
            | PkulawMcpServiceProbeStatus::ProtocolError
            | PkulawMcpServiceProbeStatus::ServerError
            | PkulawMcpServiceProbeStatus::Unavailable
    )
}

fn should_try_standard_handshake(status: PkulawMcpServiceProbeStatus) -> bool {
    status == PkulawMcpServiceProbeStatus::ProtocolError
}

fn aggregate_probe_status(services: &[PkulawMcpServiceProbeResult]) -> PkulawMcpProbeStatus {
    let success_count = services
        .iter()
        .filter(|result| result.status == PkulawMcpServiceProbeStatus::Success)
        .count();
    if success_count == services.len() && !services.is_empty() {
        PkulawMcpProbeStatus::Connected
    } else if success_count > 0 {
        PkulawMcpProbeStatus::Partial
    } else if !services.is_empty()
        && services
            .iter()
            .all(|result| result.status == PkulawMcpServiceProbeStatus::Unauthorized)
    {
        PkulawMcpProbeStatus::Unauthorized
    } else if services
        .iter()
        .any(|result| result.status == PkulawMcpServiceProbeStatus::Forbidden)
    {
        PkulawMcpProbeStatus::NoAccess
    } else if all_services_have_status(services, PkulawMcpServiceProbeStatus::NetworkError) {
        PkulawMcpProbeStatus::NetworkError
    } else if all_services_have_status(services, PkulawMcpServiceProbeStatus::Timeout) {
        PkulawMcpProbeStatus::Timeout
    } else if all_services_have_status(services, PkulawMcpServiceProbeStatus::RateLimited) {
        PkulawMcpProbeStatus::RateLimited
    } else if all_services_have_status(services, PkulawMcpServiceProbeStatus::ProtocolError) {
        PkulawMcpProbeStatus::ProtocolError
    } else if all_services_have_status(services, PkulawMcpServiceProbeStatus::ServerError) {
        PkulawMcpProbeStatus::ServerError
    } else {
        PkulawMcpProbeStatus::Unavailable
    }
}

fn all_services_have_status(
    services: &[PkulawMcpServiceProbeResult],
    status: PkulawMcpServiceProbeStatus,
) -> bool {
    !services.is_empty() && services.iter().all(|result| result.status == status)
}

fn success_result(
    service: PkulawMcpServiceSpec,
    endpoint: String,
    success: ProbeSuccess,
) -> PkulawMcpServiceProbeResult {
    let tool_count = success.tool_names.len();
    let message = match success.mode {
        ProbeMode::Standard => format!("MCP 初始化成功，发现 {tool_count} 个工具"),
        ProbeMode::OfficialStatelessToolsList => {
            format!("官方兼容模式连接成功，发现 {tool_count} 个工具")
        }
    };
    PkulawMcpServiceProbeResult {
        service_id: service.id.to_string(),
        status: PkulawMcpServiceProbeStatus::Success,
        endpoint,
        tool_count,
        tool_names: success.tool_names,
        message,
    }
}

fn failure_result(
    service: PkulawMcpServiceSpec,
    endpoint: String,
    status: PkulawMcpServiceProbeStatus,
) -> PkulawMcpServiceProbeResult {
    PkulawMcpServiceProbeResult {
        service_id: service.id.to_string(),
        status,
        endpoint,
        tool_count: 0,
        tool_names: Vec::new(),
        message: status_message(status).to_string(),
    }
}

fn cancelled_result(service: PkulawMcpServiceSpec) -> PkulawMcpServiceProbeResult {
    failure_result(
        service,
        endpoint_url(service.invoke_path),
        PkulawMcpServiceProbeStatus::Cancelled,
    )
}

fn unavailable_result(service: PkulawMcpServiceSpec) -> PkulawMcpServiceProbeResult {
    failure_result(
        service,
        endpoint_url(service.invoke_path),
        PkulawMcpServiceProbeStatus::Unavailable,
    )
}

fn status_message(status: PkulawMcpServiceProbeStatus) -> &'static str {
    match status {
        PkulawMcpServiceProbeStatus::Success => "MCP 初始化成功",
        PkulawMcpServiceProbeStatus::Unauthorized => "Token 无效或已过期",
        PkulawMcpServiceProbeStatus::Forbidden => "当前账号未开通或该服务已过期",
        PkulawMcpServiceProbeStatus::NotFound => "服务端点不可用",
        PkulawMcpServiceProbeStatus::RateLimited => "服务暂时限流，请稍后再试",
        PkulawMcpServiceProbeStatus::Timeout => "连接超时",
        PkulawMcpServiceProbeStatus::Cancelled => "检测已取消",
        PkulawMcpServiceProbeStatus::NetworkError => "网络连接失败",
        PkulawMcpServiceProbeStatus::ProtocolError => "MCP 协议握手失败",
        PkulawMcpServiceProbeStatus::ServerError => "北大法宝网关返回服务器错误",
        PkulawMcpServiceProbeStatus::Unavailable => "服务暂不可用",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn result(status: PkulawMcpServiceProbeStatus) -> PkulawMcpServiceProbeResult {
        failure_result(PKULAW_MCP_SERVICES[0], "endpoint".to_string(), status)
    }

    #[test]
    fn exposes_the_fixed_official_service_allowlist() {
        let services = list_pkulaw_mcp_services();
        assert_eq!(services.len(), 9);
        assert_eq!(services[0].id, "law-keyword");
        assert!(services.iter().all(|service| {
            service.endpoint.starts_with(PKULAW_MCP_GATEWAY) && service.endpoint.ends_with("/mcp")
        }));
    }

    #[test]
    fn normalizes_to_a_complete_authorization_value_without_accepting_invalid_headers() {
        assert_eq!(
            normalize_authorization(" Bearer token-value ").unwrap(),
            "Bearer token-value"
        );
        assert_eq!(
            normalize_authorization("bearer token-value").unwrap(),
            "Bearer token-value"
        );
        assert_eq!(
            normalize_authorization("‘Bearer token-value’").unwrap(),
            "Bearer token-value"
        );
        assert_eq!(
            normalize_authorization("token-value").unwrap(),
            "Bearer token-value"
        );
        assert!(normalize_authorization("Bearer \nsecret").is_err());
        assert!(normalize_authorization("Bearer ").is_err());
        assert!(normalize_authorization("  ").is_err());
    }

    #[test]
    fn classifies_http_and_protocol_failures_without_returning_upstream_bodies() {
        assert_eq!(
            classify_probe_error("unexpected server response: HTTP 401 Unauthorized: secret"),
            PkulawMcpServiceProbeStatus::Unauthorized
        );
        assert_eq!(
            classify_probe_error("HTTP 403 Forbidden"),
            PkulawMcpServiceProbeStatus::Forbidden
        );
        assert_eq!(
            classify_probe_error("HTTP 405 Method Not Allowed"),
            PkulawMcpServiceProbeStatus::NotFound
        );
        assert_eq!(
            classify_probe_error("JSON-RPC error: invalid request"),
            PkulawMcpServiceProbeStatus::ProtocolError
        );
        assert_eq!(
            classify_probe_error("HTTP 400 Bad Request"),
            PkulawMcpServiceProbeStatus::ProtocolError
        );
        assert_eq!(
            classify_probe_error("unexpected server response: HTTP 502 Bad Gateway"),
            PkulawMcpServiceProbeStatus::ServerError
        );
    }

    #[test]
    fn parses_official_json_and_sse_tools_list_responses() {
        assert_eq!(
            parse_tools_list_response(
                r#"{"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"search_law"}]}}"#,
            )
            .unwrap(),
            vec!["search_law"]
        );
        assert_eq!(
            parse_tools_list_response(
                "event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"tools\":[{\"name\":\"search_case\"}]}}\n\n",
            )
            .unwrap(),
            vec!["search_case"]
        );
        assert_eq!(
            parse_tools_list_response(
                r#"{"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"Unauthorized"}}"#,
            )
            .unwrap_err()
            .status,
            PkulawMcpServiceProbeStatus::Unauthorized
        );
    }

    #[test]
    fn preserves_text_blocks_when_structured_content_is_also_present() {
        let result = serde_json::json!({
            "structuredContent": { "status": "success" },
            "content": [
                {
                    "type": "text",
                    "text": "根据《[中华人民共和国民法典](https://www.pkulaw.com/chl/example.html)》的规定"
                }
            ]
        });

        let normalized = normalize_tool_result(&result).unwrap();
        assert_eq!(
            normalized.data,
            Some(serde_json::json!({ "status": "success" }))
        );
        assert_eq!(
            normalized.text.as_deref(),
            Some("根据《[中华人民共和国民法典](https://www.pkulaw.com/chl/example.html)》的规定")
        );
        assert!(!normalized.is_error);
    }

    #[test]
    fn aggregates_probe_status_by_success_and_access_failures() {
        let connected = vec![result(PkulawMcpServiceProbeStatus::Success); 9];
        assert_eq!(
            aggregate_probe_status(&connected),
            PkulawMcpProbeStatus::Connected
        );

        let mut partial = connected;
        partial[0] = result(PkulawMcpServiceProbeStatus::Forbidden);
        assert_eq!(
            aggregate_probe_status(&partial),
            PkulawMcpProbeStatus::Partial
        );

        let unauthorized = vec![result(PkulawMcpServiceProbeStatus::Unauthorized); 9];
        assert_eq!(
            aggregate_probe_status(&unauthorized),
            PkulawMcpProbeStatus::Unauthorized
        );

        let no_access = vec![result(PkulawMcpServiceProbeStatus::Forbidden); 9];
        assert_eq!(
            aggregate_probe_status(&no_access),
            PkulawMcpProbeStatus::NoAccess
        );

        let network_error = vec![result(PkulawMcpServiceProbeStatus::NetworkError); 9];
        assert_eq!(
            aggregate_probe_status(&network_error),
            PkulawMcpProbeStatus::NetworkError
        );

        let server_error = vec![result(PkulawMcpServiceProbeStatus::ServerError); 9];
        assert_eq!(
            aggregate_probe_status(&server_error),
            PkulawMcpProbeStatus::ServerError
        );
    }
}
