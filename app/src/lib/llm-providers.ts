import type { LlmConfig, ThinkingLevel } from "@/stores/app-store"
import { getLlmModelCapabilities } from "@/lib/llm-model-capabilities"
import { getModelThinkingLevel } from "@/lib/llm-thinking-config"
import {
  getModel,
  getProvider,
  normalizeModel,
  normalizeModelEffortLevel,
  type ProviderDef,
  type ProviderId,
} from "@/lib/zhenguo-models"
import {
  parsedContentToolCallToRequest,
  parseContentToolCallsFromText,
  stripContentToolCallBlocks,
} from "@/lib/content-tool-call-parser"
import { getMaxOutputTokens } from "@/lib/llm-context-budget"

function thinkingActive(level: ThinkingLevel): boolean {
  return level !== "off"
}

export interface ToolDefinition {
  type: "function"
  permissions?: string[]
  function: {
    name: string
    description: string
    parameters: {
      type: "object"
      properties: Record<string, unknown>
      required?: string[]
    }
  }
}

export interface ToolCallRequest {
  id: string
  type: "function"
  function: {
    name: string
    arguments: string
  }
}

export type ThinkingBlock =
  | {
      type: "thinking"
      thinking: string
      signature?: string
    }
  | {
      type: "redacted_thinking"
      data: string
    }

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool"
  content: string
  tool_calls?: ToolCallRequest[]
  tool_call_id?: string
  thinkingBlocks?: ThinkingBlock[]
  usage?: LlmUsage
}

export interface LlmUsage {
  inputTokens?: number
  outputTokens?: number
}

function normalizeUsage(inputTokens: unknown, outputTokens: unknown): LlmUsage | undefined {
  const input = typeof inputTokens === "number" && Number.isFinite(inputTokens)
    ? Math.max(0, Math.floor(inputTokens))
    : undefined
  const output = typeof outputTokens === "number" && Number.isFinite(outputTokens)
    ? Math.max(0, Math.floor(outputTokens))
    : undefined
  return input === undefined && output === undefined
    ? undefined
    : { inputTokens: input, outputTokens: output }
}

export type StreamEvent =
  | { type: "content"; delta: string }
  | {
      type: "thinking"
      index: number
      thinkingDelta?: string
      signatureDelta?: string
      block?: ThinkingBlock
    }
  | { type: "tool_call"; index: number; id?: string; name?: string; argumentsDelta?: string }
  | { type: "finish"; reason: "stop" | "tool_calls" | "length" }
  | { type: "error"; message: string }
  | { type: "usage"; inputTokens?: number; outputTokens?: number }

export interface BuildBodyOptions {
  toolChoice?: "auto" | "none" | "required"
  tools?: ToolDefinition[]
  maxOutputTokens?: number
  reasoningMode?: "configured" | "minimal" | "disabled"
}

interface ResponseChoice {
  finish_reason?: unknown
  message?: {
    content?: string | null
    reasoning_content?: string | null
    reasoning_details?: unknown
    tool_calls?: Array<{
      id?: string
      type?: "function"
      function?: {
        name?: string
        arguments?: string
      }
    }>
  }
}

export interface ProviderConfig {
  url: string
  headers: Record<string, string>
  buildBody: (messages: ChatMessage[], options?: BuildBodyOptions) => unknown
  parseStream: (line: string) => StreamEvent | StreamEvent[] | null
  parseResponse: (payload: unknown) => {
    content: string
    toolCalls: ToolCallRequest[]
    thinkingBlocks?: ThinkingBlock[]
    usage?: LlmUsage
    finishReason?: "stop" | "tool_calls" | "length"
  }
}

const JSON_CONTENT_TYPE = "application/json"

function safeParseJsonObject(input: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(input)
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function getSelectedApiKey(config: LlmConfig): string {
  return config.apiKeys[config.selectedProvider] ?? ""
}

// 各家 provider 的"原生 web 搜索"server-side tool schema。
// 只有用户偏好开启且当前模型能力登记为 native 时，才返回 server-side tool。
//
// 当前支持矩阵(2026-07):
// - openai   :Responses API 的 `{type: "web_search"}` 已 GA,server-side 自动执行
// - anthropic:Messages API 的 web_search_20260209 块在 stream 里需要单独的 server_tool_use
//             / web_search_tool_result 解析路径,以及消息历史里完整保留这些块,本仓库
//             尚未适配,先返回 null 让 UI 灰化
// - glm      :chat completions 不接受非 function tool；由应用层 web_search function tool
//             适配独立 Tool API，因此这里没有原生 server tool
// - kimi     :官方联网搜索仍在更新，文档暂不建议用于生产流程
// - minimax  :plugin_web_search 启用条件不明朗,实测会报"调用失败",先返回 null
// - deepseek :API 层无内置 web search,只能切到其他模型
function buildNativeWebSearchTool(config: LlmConfig): Record<string, unknown> | null {
  const capabilities = getLlmModelCapabilities(config)
  return capabilities.webSearchEnabled && capabilities.webSearchMode === "native"
    ? { type: "web_search" }
    : null
}

export function providerSupportsNativeWebSearch(providerId: ProviderId): boolean {
  const provider = getProvider(providerId)
  return getModel(providerId, provider.defaultModel).webSearch === "native"
}

// GLM 走独立 Tool API,通过应用层 web_search function tool 暴露给模型。
// 这里集中判断"是否走应用层适配",settings/工具栏 UI 取这个判断决定开关是否可用。
function providerUsesApplicationWebSearch(providerId: ProviderId): boolean {
  const provider = getProvider(providerId)
  return getModel(providerId, provider.defaultModel).webSearch === "application"
}

// 总判断:当前 provider 是否能用联网搜索(原生 server tool 或应用层适配二者之一)。
export function providerSupportsWebSearch(providerId: ProviderId): boolean {
  return (
    providerSupportsNativeWebSearch(providerId) || providerUsesApplicationWebSearch(providerId)
  )
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "")
}

function buildProviderUrl(provider: ProviderDef, path: string): string {
  return `${normalizeBaseUrl(provider.baseUrl)}${path.startsWith("/") ? path : `/${path}`}`
}

function buildAnthropicMessagesBody(
  config: LlmConfig,
  messages: ChatMessage[],
  options: BuildBodyOptions = {},
): Record<string, unknown> {
  const model = normalizeModel(config.selectedProvider, config.selectedModel)
  const systemParts: string[] = []
  const anthropicMessages: Array<{ role: "user" | "assistant"; content: Array<Record<string, unknown>> }> = []
  let pendingToolResults: Array<Record<string, unknown>> = []
  let seenConversationMessage = false

  const flushToolResults = () => {
    if (pendingToolResults.length === 0) {
      return
    }

    anthropicMessages.push({
      role: "user",
      content: pendingToolResults,
    })
    pendingToolResults = []
  }

  for (const message of messages) {
    if (message.role === "system") {
      if (message.content) {
        if (!seenConversationMessage) {
          systemParts.push(message.content)
        } else {
          flushToolResults()
          anthropicMessages.push({
            role: "user",
            content: [{
              type: "text",
              text: `<system_instruction>\n${message.content}\n</system_instruction>`,
            }],
          })
        }
      }
      continue
    }

    if (message.role === "tool") {
      seenConversationMessage = true
      if (!message.tool_call_id) {
        continue
      }

      pendingToolResults.push({
        type: "tool_result",
        tool_use_id: message.tool_call_id,
        content: message.content,
      })
      continue
    }

    flushToolResults()
    seenConversationMessage = true

    if (message.role === "user") {
      if (!message.content) {
        continue
      }

      anthropicMessages.push({
        role: "user",
        content: [{ type: "text", text: message.content }],
      })
      continue
    }

    const content: Array<Record<string, unknown>> = []
    for (const thinkingBlock of message.thinkingBlocks ?? []) {
      if (thinkingBlock.type === "thinking" && thinkingBlock.thinking) {
        content.push({
          type: "thinking",
          thinking: thinkingBlock.thinking,
          ...(thinkingBlock.signature ? { signature: thinkingBlock.signature } : {}),
        })
        continue
      }

      if (thinkingBlock.type === "redacted_thinking" && thinkingBlock.data) {
        content.push({
          type: "redacted_thinking",
          data: thinkingBlock.data,
        })
      }
    }

    if (message.content) {
      content.push({ type: "text", text: message.content })
    }

    for (const toolCall of message.tool_calls ?? []) {
      content.push({
        type: "tool_use",
        id: toolCall.id,
        name: toolCall.function.name,
        input: safeParseJsonObject(toolCall.function.arguments || "{}"),
      })
    }

    if (content.length > 0) {
      anthropicMessages.push({
        role: "assistant",
        content,
      })
    }
  }

  flushToolResults()

  const body: Record<string, unknown> = {
    model,
    max_tokens: getMaxOutputTokens(config, options.maxOutputTokens),
    stream: true,
    messages: anthropicMessages,
  }

  if (options.reasoningMode !== "disabled") {
    body.thinking = { type: "adaptive" }
    body.output_config = {
      effort: options.reasoningMode === "minimal" ? "low" : config.effortLevel,
    }
  }

  if (systemParts.length > 0) {
    body.system = systemParts.join("\n\n")
  }

  const anthropicTools: Array<Record<string, unknown>> = []
  if (options.tools?.length) {
    for (const tool of options.tools) {
      anthropicTools.push({
        name: tool.function.name,
        description: tool.function.description,
        input_schema: tool.function.parameters,
      })
    }
  }
  const nativeWebSearch = buildNativeWebSearchTool(config)
  if (nativeWebSearch) {
    anthropicTools.push(nativeWebSearch)
  }
  if (anthropicTools.length > 0) {
    body.tools = anthropicTools
  }

  if (options.toolChoice && options.tools?.length) {
    body.tool_choice = {
      type: options.toolChoice === "required" ? "any" : options.toolChoice,
    }
  }

  return body
}

function mapAnthropicStopReason(reason: unknown): "stop" | "tool_calls" | "length" {
  switch (reason) {
    case "tool_use":
      return "tool_calls"
    case "max_tokens":
      return "length"
    case "end_turn":
    default:
      return "stop"
  }
}

function parseAnthropicLine(
  line: string,
  thinkingEnabled: boolean = false,
): StreamEvent | StreamEvent[] | null {
  if (line.startsWith("event:")) return null
  if (!line.startsWith("data:")) return null

  const data = line.slice(5).trim()
  if (!data || data === "[DONE]") return null

  try {
    const parsed = JSON.parse(data) as {
      type?: string
      index?: number
      content_block_index?: number
      content_block?: {
        type?: string
        index?: number
        id?: string
        name?: string
        thinking?: string
        signature?: string
        data?: string
      }
      delta?: {
        type?: string
        text?: string
        thinking?: string
        signature?: string
        partial_json?: string
        stop_reason?: unknown
      }
      error?: {
        message?: string
        type?: string
      }
      message?: {
        usage?: { input_tokens?: number; output_tokens?: number }
      }
      usage?: { input_tokens?: number; output_tokens?: number }
    }

    switch (parsed.type) {
      case "message_start": {
        const events: StreamEvent[] = []
        if (thinkingEnabled) {
          events.push({
            type: "thinking",
            index: 0,
            block: { type: "thinking", thinking: "" },
          })
        }
        const usage = normalizeUsage(
          parsed.message?.usage?.input_tokens,
          parsed.message?.usage?.output_tokens,
        )
        if (usage) {
          events.push({
            type: "usage",
            ...usage,
          })
        }
        if (events.length === 0) return null
        return events.length === 1 ? events[0] : events
      }
      case "content_block_start": {
        if (parsed.content_block?.type === "thinking") {
          return {
            type: "thinking",
            index:
              typeof parsed.index === "number"
                ? parsed.index
                : typeof parsed.content_block.index === "number"
                  ? parsed.content_block.index
                  : 0,
            block: {
              type: "thinking",
              thinking: parsed.content_block.thinking ?? "",
              signature: parsed.content_block.signature,
            },
          }
        }

        if (parsed.content_block?.type === "redacted_thinking") {
          return {
            type: "thinking",
            index:
              typeof parsed.index === "number"
                ? parsed.index
                : typeof parsed.content_block.index === "number"
                  ? parsed.content_block.index
                  : 0,
            block: {
              type: "redacted_thinking",
              data: parsed.content_block.data ?? "",
            },
          }
        }

        if (parsed.content_block?.type !== "tool_use") {
          return null
        }

        return {
          type: "tool_call",
          index:
            typeof parsed.index === "number"
              ? parsed.index
              : typeof parsed.content_block.index === "number"
                ? parsed.content_block.index
                : 0,
          id: parsed.content_block.id,
          name: parsed.content_block.name,
          argumentsDelta: "",
        }
      }
      case "content_block_delta": {
        if (parsed.delta?.type === "text_delta" && parsed.delta.text) {
          return { type: "content", delta: parsed.delta.text }
        }

        if (parsed.delta?.type === "thinking_delta") {
          return {
            type: "thinking",
            index:
              typeof parsed.content_block_index === "number"
                ? parsed.content_block_index
                : typeof parsed.index === "number"
                  ? parsed.index
                  : 0,
            thinkingDelta: parsed.delta.thinking ?? "",
          }
        }

        if (parsed.delta?.type === "signature_delta") {
          return {
            type: "thinking",
            index:
              typeof parsed.content_block_index === "number"
                ? parsed.content_block_index
                : typeof parsed.index === "number"
                  ? parsed.index
                  : 0,
            signatureDelta: parsed.delta.signature ?? "",
          }
        }

        if (parsed.delta?.type === "input_json_delta") {
          return {
            type: "tool_call",
            index:
              typeof parsed.content_block_index === "number"
                ? parsed.content_block_index
                : typeof parsed.index === "number"
                  ? parsed.index
                  : 0,
            argumentsDelta: parsed.delta.partial_json ?? "",
          }
        }

        return null
      }
      case "message_delta": {
        const events: StreamEvent[] = []
        const usage = normalizeUsage(parsed.usage?.input_tokens, parsed.usage?.output_tokens)
        if (usage) {
          events.push({
            type: "usage",
            ...usage,
          })
        }
        if (parsed.delta && "stop_reason" in parsed.delta) {
          events.push({
            type: "finish",
            reason: mapAnthropicStopReason(parsed.delta.stop_reason),
          })
        }
        if (events.length === 0) return null
        return events.length === 1 ? events[0] : events
      }
      case "error": {
        const message = parsed.error?.message?.trim()
        const type = parsed.error?.type?.trim()
        return {
          type: "error",
          message: message && type ? `${message} (${type})` : message || type || "LLM 服务返回错误",
        }
      }
      default:
        return null
    }
  } catch {
    return null
  }
}

function parseAnthropicResponse(payload: unknown): {
  content: string
  toolCalls: ToolCallRequest[]
  thinkingBlocks?: ThinkingBlock[]
  usage?: LlmUsage
  finishReason?: "stop" | "tool_calls" | "length"
} {
  const parsed = payload as {
    content?: Array<{
      type?: string
      text?: string
      thinking?: string
      signature?: string
      data?: string
      id?: string
      name?: string
      input?: unknown
    }>
    usage?: { input_tokens?: number; output_tokens?: number }
    stop_reason?: unknown
  }

  const content = (parsed.content ?? [])
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text ?? "")
    .join("")

  const toolCalls = (parsed.content ?? [])
    .filter((block) => block.type === "tool_use" && typeof block.id === "string" && typeof block.name === "string")
    .map((block) => ({
      id: block.id ?? "",
      type: "function" as const,
      function: {
        name: block.name ?? "",
        arguments: JSON.stringify(block.input ?? {}),
      },
    }))

  const thinkingBlocks: ThinkingBlock[] = (parsed.content ?? [])
    .filter((block) =>
      (block.type === "thinking" && typeof block.thinking === "string") ||
      (block.type === "redacted_thinking" && typeof block.data === "string"),
    )
    .map((block) => {
      if (block.type === "redacted_thinking") {
        return {
          type: "redacted_thinking" as const,
          data: block.data ?? "",
        }
      }

      return {
        type: "thinking" as const,
        thinking: block.thinking ?? "",
        signature: block.signature,
      }
    })

  return {
    content,
    toolCalls,
    ...(thinkingBlocks.length > 0 ? { thinkingBlocks } : {}),
    ...(normalizeUsage(parsed.usage?.input_tokens, parsed.usage?.output_tokens)
      ? { usage: normalizeUsage(parsed.usage?.input_tokens, parsed.usage?.output_tokens) }
      : {}),
    finishReason: mapAnthropicStopReason(parsed.stop_reason),
  }
}

function serializeThinkingBlocks(blocks: ThinkingBlock[] | undefined): string {
  return (blocks ?? [])
    .map((block) => block.type === "thinking" ? block.thinking : "")
    .filter(Boolean)
    .join("")
}

function buildChatReasoningDetails(blocks: ThinkingBlock[] | undefined): Array<Record<string, unknown>> {
  return (blocks ?? [])
    .filter((block) => block.type === "thinking" && block.thinking)
    .map((block) => ({
      type: "reasoning.text",
      text: block.type === "thinking" ? block.thinking : "",
    }))
}

function applyOpenAIChatThinkingParams(
  body: Record<string, unknown>,
  config: LlmConfig,
  options: BuildBodyOptions,
): void {
  const providerId = config.selectedProvider
  const reducedReasoning = options.reasoningMode === "minimal"
    || options.reasoningMode === "disabled"
  if (providerId === "kimi") {
    body.reasoning_effort = reducedReasoning
      ? "low"
      : normalizeModelEffortLevel(
          providerId,
          config.selectedModel,
          config.effortLevel,
        )
    return
  }

  if (providerId === "deepseek") {
    body.thinking = { type: "enabled" }
    // DeepSeek maps the requested effort to each concrete model server-side.
    // The effort selector is the complete control: low/high/max always enables thinking.
    body.reasoning_effort = reducedReasoning
      ? "low"
      : normalizeModelEffortLevel(
          providerId,
          config.selectedModel,
          config.effortLevel,
        )
    return
  }

  const thinkingLevel: ThinkingLevel = getModelThinkingLevel(config)
  const thinkingOn = thinkingActive(thinkingLevel)

  if (providerId === "glm") {
    body.thinking = { type: !reducedReasoning && thinkingOn ? "enabled" : "disabled" }
    return
  }

  if (providerId === "minimax") {
    body.reasoning_split = !reducedReasoning && thinkingOn
  }
}

function buildChatCompletionsBody(
  config: LlmConfig,
  messages: ChatMessage[],
  options: BuildBodyOptions = {},
): Record<string, unknown> {
  const provider = getProvider(config.selectedProvider)
  const model = normalizeModel(config.selectedProvider, config.selectedModel)
  const chatMessages: Array<Record<string, unknown>> = []

  for (const message of messages) {
    if (message.role === "system" || message.role === "user") {
      if (message.content) {
        chatMessages.push({
          role: message.role,
          content: message.content,
        })
      }
      continue
    }

    if (message.role === "assistant") {
      const reasoningContent = serializeThinkingBlocks(message.thinkingBlocks)
      const reasoningDetails = buildChatReasoningDetails(message.thinkingBlocks)
      const toolCalls = (message.tool_calls ?? []).map((toolCall) => ({
        id: toolCall.id,
        type: "function",
        function: {
          name: toolCall.function.name,
          arguments: toolCall.function.arguments || "{}",
        },
      }))

      if (message.content || reasoningContent || reasoningDetails.length > 0 || toolCalls.length > 0) {
        chatMessages.push({
          role: "assistant",
          content: message.content || null,
          ...(
            reasoningContent && (
              provider.id === "deepseek"
              || provider.id === "glm"
              || provider.id === "kimi"
            )
              ? { reasoning_content: reasoningContent }
              : {}
          ),
          ...(
            reasoningDetails.length > 0 && provider.id === "minimax"
              ? { reasoning_details: reasoningDetails }
              : {}
          ),
          ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
        })
      }
      continue
    }

    if (message.role === "tool" && message.tool_call_id) {
      chatMessages.push({
        role: "tool",
        tool_call_id: message.tool_call_id,
        content: message.content,
      })
    }
  }

  const body: Record<string, unknown> = {
    model,
    messages: chatMessages,
    stream: true,
    stream_options: { include_usage: true },
  }

  const maxOutputTokens = getMaxOutputTokens(config, options.maxOutputTokens)
  if (provider.id === "kimi") {
    body.max_completion_tokens = maxOutputTokens
  } else {
    body.max_tokens = maxOutputTokens
  }

  applyOpenAIChatThinkingParams(body, config, options)

  const chatTools: Array<Record<string, unknown>> = []
  if (options.tools?.length) {
    for (const tool of options.tools) {
      chatTools.push({
        type: "function",
        function: {
          name: tool.function.name,
          description: tool.function.description,
          parameters: tool.function.parameters,
        },
      })
    }
  }
  const nativeWebSearch = buildNativeWebSearchTool(config)
  if (nativeWebSearch) {
    chatTools.push(nativeWebSearch)
  }
  if (chatTools.length > 0) {
    body.tools = chatTools
  }

  if (options.toolChoice && options.tools?.length) {
    body.tool_choice = options.toolChoice
  }

  return body
}

function mapChatCompletionsFinishReason(reason: unknown): "stop" | "tool_calls" | "length" {
  switch (reason) {
    case "tool_calls":
      return "tool_calls"
    case "length":
      return "length"
    case "stop":
    default:
      return "stop"
  }
}

function parseChatCompletionsLine(line: string): StreamEvent | StreamEvent[] | null {
  if (line.startsWith("event:")) return null
  if (!line.startsWith("data:")) return null

  const data = line.slice(5).trim()
  if (!data || data === "[DONE]") return null

  try {
    const parsed = JSON.parse(data) as {
      error?: {
        message?: string
        type?: string
      }
      choices?: Array<{
        finish_reason?: unknown
        delta?: {
          content?: string | null
          reasoning_content?: string | null
          reasoning_details?: unknown
          tool_calls?: Array<{
            index?: number
            id?: string
            function?: {
              name?: string
              arguments?: string
            }
          }>
        }
      }>
      usage?: { prompt_tokens?: number; completion_tokens?: number }
    }
    const choice = parsed.choices?.[0]
    if (!choice) {
      const usage = normalizeUsage(
        parsed.usage?.prompt_tokens,
        parsed.usage?.completion_tokens,
      )
      if (usage) {
        return {
          type: "usage",
          ...usage,
        }
      }
      const message = parsed.error?.message?.trim()
      const type = parsed.error?.type?.trim()
      return parsed.error
        ? {
            type: "error",
            message: message && type ? `${message} (${type})` : message || type || "LLM 服务返回错误",
          }
        : null
    }

    const events: StreamEvent[] = []
    const usage = normalizeUsage(parsed.usage?.prompt_tokens, parsed.usage?.completion_tokens)
    if (usage) {
      events.push({
        type: "usage",
        ...usage,
      })
    }
    const reasoningDelta = parseOpenAIChatThinkingDelta(choice.delta)
    if (reasoningDelta) {
      events.push({
        type: "thinking",
        index: 0,
        thinkingDelta: reasoningDelta,
      })
    }

    for (const toolCall of choice.delta?.tool_calls ?? []) {
      events.push({
        type: "tool_call",
        index: typeof toolCall.index === "number" ? toolCall.index : 0,
        id: toolCall.id,
        name: toolCall.function?.name,
        argumentsDelta: toolCall.function?.arguments ?? "",
      })
    }

    if (choice.delta?.content) {
      events.push({ type: "content", delta: choice.delta.content })
    }

    if (choice.finish_reason) {
      events.push({
        type: "finish",
        reason: mapChatCompletionsFinishReason(choice.finish_reason),
      })
    }

    if (events.length === 0) return null
    return events.length === 1 ? events[0] : events
  } catch {
    return null
  }
}

function parseOpenAIChatThinkingDelta(delta: { reasoning_content?: string | null; reasoning_details?: unknown } | undefined): string {
  if (!delta) return ""
  if (typeof delta.reasoning_content === "string" && delta.reasoning_content) {
    return delta.reasoning_content
  }
  return parseReasoningDetailsText(delta.reasoning_details)
}

function parseOpenAIChatThinkingBlocks(message: {
  reasoning_content?: string | null
  reasoning_details?: unknown
} | undefined): ThinkingBlock[] {
  const thinking = [
    typeof message?.reasoning_content === "string" ? message.reasoning_content : "",
    parseReasoningDetailsText(message?.reasoning_details),
  ].filter(Boolean).join("")

  return thinking ? [{ type: "thinking", thinking }] : []
}

function parseReasoningDetailsText(details: unknown): string {
  if (!Array.isArray(details)) {
    return ""
  }

  return details
    .map((detail) => {
      if (!detail || typeof detail !== "object") {
        return ""
      }
      const record = detail as Record<string, unknown>
      if (typeof record.text === "string") {
        return record.text
      }
      if (typeof record.reasoning_content === "string") {
        return record.reasoning_content
      }
      return ""
    })
    .join("")
}

function parseChatCompletionsResponse(payload: unknown): {
  content: string
  toolCalls: ToolCallRequest[]
  thinkingBlocks?: ThinkingBlock[]
  usage?: LlmUsage
  finishReason?: "stop" | "tool_calls" | "length"
} {
  const parsed = payload as {
    choices?: ResponseChoice[]
    usage?: { prompt_tokens?: number; completion_tokens?: number }
  }
  const message = parsed.choices?.[0]?.message
  const thinkingBlocks = parseOpenAIChatThinkingBlocks(message)
  const rawContent = typeof message?.content === "string" ? message.content : ""
  const contentToolCalls = parseContentToolCallsFromText(rawContent).map((toolCall, index) =>
    parsedContentToolCallToRequest(toolCall, `content_tool_call_${index}`),
  )

  return {
    content: stripContentToolCallBlocks(rawContent),
    toolCalls: [...parseToolCallsFromResponse(payload), ...contentToolCalls],
    ...(thinkingBlocks.length > 0 ? { thinkingBlocks } : {}),
    ...(normalizeUsage(parsed.usage?.prompt_tokens, parsed.usage?.completion_tokens)
      ? { usage: normalizeUsage(parsed.usage?.prompt_tokens, parsed.usage?.completion_tokens) }
      : {}),
    ...(parsed.choices?.[0]?.finish_reason
      ? { finishReason: mapChatCompletionsFinishReason(parsed.choices[0].finish_reason) }
      : {}),
  }
}

function buildResponsesBody(
  config: LlmConfig,
  messages: ChatMessage[],
  options: BuildBodyOptions = {},
): Record<string, unknown> {
  const model = normalizeModel(config.selectedProvider, config.selectedModel)
  const systemParts: string[] = []
  const input: Array<Record<string, unknown>> = []
  let seenConversationMessage = false

  for (const message of messages) {
    if (message.role === "system") {
      if (message.content) {
        if (!seenConversationMessage) {
          systemParts.push(message.content)
        } else {
          input.push({
            type: "message",
            role: "user",
            content: [{
              type: "input_text",
              text: `<system_instruction>\n${message.content}\n</system_instruction>`,
            }],
          })
        }
      }
      continue
    }
    seenConversationMessage = true

    if (message.role === "user" && message.content) {
      input.push({
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: message.content }],
      })
      continue
    }

    if (message.role === "assistant") {
      if (message.content) {
        input.push({
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: message.content }],
        })
      }

      for (const toolCall of message.tool_calls ?? []) {
        input.push({
          type: "function_call",
          call_id: toolCall.id,
          name: toolCall.function.name,
          arguments: toolCall.function.arguments || "{}",
        })
      }
      continue
    }

    if (message.role === "tool" && message.tool_call_id) {
      input.push({
        type: "function_call_output",
        call_id: message.tool_call_id,
        output: message.content,
      })
    }
  }

  const body: Record<string, unknown> = {
    model,
    stream: true,
    store: false,
    max_output_tokens: getMaxOutputTokens(config, options.maxOutputTokens),
    input,
  }

  if (options.reasoningMode !== "disabled") {
    body.reasoning = {
      effort: options.reasoningMode === "minimal" ? "low" : config.effortLevel,
      summary: "auto",
    }
  }

  if (systemParts.length > 0) {
    body.instructions = systemParts.join("\n\n")
  }

  const responsesTools: Array<Record<string, unknown>> = []
  if (options.tools?.length) {
    for (const tool of options.tools) {
      responsesTools.push({
        type: "function",
        name: tool.function.name,
        description: tool.function.description,
        parameters: tool.function.parameters,
      })
    }
  }
  const nativeWebSearch = buildNativeWebSearchTool(config)
  if (nativeWebSearch) {
    responsesTools.push(nativeWebSearch)
  }
  if (responsesTools.length > 0) {
    body.tools = responsesTools
  }

  if (options.toolChoice) {
    body.tool_choice = options.toolChoice
  }

  return body
}

function parseResponsesLine(line: string): StreamEvent | StreamEvent[] | null {
  if (line.startsWith("event:")) return null
  if (!line.startsWith("data:")) return null

  const data = line.slice(5).trim()
  if (!data || data === "[DONE]") return null

  try {
    const parsed = JSON.parse(data) as {
      type?: string
      output_index?: number
      summary_index?: number
      delta?: string
      text?: string
      item?: {
        type?: string
        call_id?: string
        name?: string
      }
      part?: {
        type?: string
        text?: string
      }
      response?: {
        status?: string
        output?: Array<{
          type?: string
        }>
        error?: {
          code?: string
          message?: string
          type?: string
        }
        reasoning?: {
          effort?: unknown
          summary?: unknown
        }
        usage?: {
          input_tokens?: number
          output_tokens?: number
          output_tokens_details?: {
            reasoning_tokens?: unknown
          }
        }
        incomplete_details?: {
          reason?: string
        }
      }
      error?: {
        code?: string
        message?: string
        type?: string
      }
      message?: string
    }

    const thinkingIndex = getResponsesThinkingIndex(parsed.output_index, parsed.summary_index)

    switch (parsed.type) {
      case "response.created":
      case "response.in_progress":
        if (hasResponsesReasoning(parsed.response)) {
          return {
            type: "thinking",
            index: thinkingIndex,
            block: { type: "thinking", thinking: "" },
          }
        }
        return null
      case "response.output_item.added":
        if (parsed.item?.type === "reasoning") {
          return {
            type: "thinking",
            index: thinkingIndex,
            block: { type: "thinking", thinking: "" },
          }
        }

        if (parsed.item?.type !== "function_call") {
          return null
        }

        return {
          type: "tool_call",
          index: typeof parsed.output_index === "number" ? parsed.output_index : 0,
          id: parsed.item.call_id,
          name: parsed.item.name,
          argumentsDelta: "",
        }
      case "response.reasoning_summary_text.delta":
      case "response.reasoning_text.delta":
        if (parsed.delta) {
          return {
            type: "thinking",
            index: thinkingIndex,
            thinkingDelta: parsed.delta,
          }
        }
        return null
      case "response.reasoning_summary_text.done":
      case "response.reasoning_text.done": {
        const text = parsed.text ?? parsed.part?.text
        if (typeof text === "string") {
          return {
            type: "thinking",
            index: thinkingIndex,
            block: { type: "thinking", thinking: text },
          }
        }
        return null
      }
      case "response.function_call_arguments.delta":
        return {
          type: "tool_call",
          index: typeof parsed.output_index === "number" ? parsed.output_index : 0,
          argumentsDelta: parsed.delta ?? "",
        }
      case "response.output_text.delta":
        if (parsed.delta) {
          return { type: "content", delta: parsed.delta }
        }
        return null
      case "response.completed":
      case "response.done": {
        const status = parsed.response?.status
        if (status === "failed") {
          return {
            type: "error",
            message: getResponsesFailureMessage(parsed, "LLM 服务未能完成本次响应，请重试"),
          }
        }
        if (status === "cancelled" || status === "canceled") {
          return {
            type: "error",
            message: getResponsesFailureMessage(parsed, "LLM 请求被上游取消，请重试"),
          }
        }
        if (status === "incomplete") {
          return responsesIncompleteEvent(parsed)
        }
        const events: StreamEvent[] = []
        const usage = normalizeUsage(
          parsed.response?.usage?.input_tokens,
          parsed.response?.usage?.output_tokens,
        )
        if (usage) {
          events.push({
            type: "usage",
            ...usage,
          })
        }
        const hasFunctionCall = parsed.response?.output?.some(
          (item) => item.type === "function_call",
        ) ?? false
        events.push({
          type: "finish",
          reason: hasFunctionCall ? "tool_calls" : "stop",
        })
        return events.length === 1 ? events[0] : events
      }
      case "response.incomplete":
        return responsesIncompleteEvent(parsed)
      case "response.failed":
      case "error":
        return {
          type: "error",
          message: getResponsesFailureMessage(parsed, "LLM 服务未能完成本次响应，请重试"),
        }
      case "response.cancelled":
      case "response.canceled":
        return {
          type: "error",
          message: getResponsesFailureMessage(parsed, "LLM 请求被上游取消，请重试"),
        }
      default:
        return null
    }
  } catch {
    return null
  }
}

function responsesIncompleteEvent(parsed: {
  response?: {
    incomplete_details?: { reason?: string }
    error?: { code?: string; message?: string; type?: string }
  }
  error?: { code?: string; message?: string; type?: string }
  message?: string
}): Exclude<StreamEvent, null> {
  const reason = parsed.response?.incomplete_details?.reason?.trim()
  if (reason === "max_output_tokens") {
    return { type: "finish", reason: "length" }
  }
  return {
    type: "error",
    message: getResponsesFailureMessage(
      parsed,
      reason ? `LLM 响应未完成（${reason}），请重试` : "LLM 响应未完成，请重试",
    ),
  }
}

function getResponsesFailureMessage(
  parsed: {
    response?: { error?: { code?: string; message?: string; type?: string } }
    error?: { code?: string; message?: string; type?: string }
    message?: string
  },
  fallback: string,
): string {
  const error = parsed.response?.error ?? parsed.error
  const message = error?.message?.trim() || parsed.message?.trim() || ""
  const code = error?.code?.trim() || error?.type?.trim() || ""
  if (message && code && !message.toLowerCase().includes(code.toLowerCase())) {
    return `${code}: ${message}`
  }
  return message || code || fallback
}

function getResponsesThinkingIndex(outputIndex: unknown, summaryIndex: unknown): number {
  const base = typeof outputIndex === "number" ? outputIndex : 0
  const summary = typeof summaryIndex === "number" ? summaryIndex : 0
  return base * 1000 + summary
}

function hasResponsesReasoning(
  response:
    | {
        reasoning?: {
          effort?: unknown
          summary?: unknown
        }
        usage?: {
          output_tokens_details?: {
            reasoning_tokens?: unknown
          }
        }
      }
    | undefined,
): boolean {
  const reasoningTokens = response?.usage?.output_tokens_details?.reasoning_tokens
  return (
    typeof response?.reasoning?.effort === "string" ||
    typeof response?.reasoning?.summary === "string" ||
    (typeof reasoningTokens === "number" && reasoningTokens > 0)
  )
}

function parseResponsesResponse(payload: unknown): {
  content: string
  toolCalls: ToolCallRequest[]
  thinkingBlocks?: ThinkingBlock[]
  usage?: LlmUsage
  finishReason?: "stop" | "tool_calls" | "length"
} {
  const parsed = payload as {
    output?: Array<{
      type?: string
      call_id?: string
      name?: string
      arguments?: unknown
      content?: Array<{
        type?: string
        text?: string
      }>
      summary?: Array<{
        type?: string
        text?: string
      }>
      text?: string
    }>
    reasoning?: {
      effort?: unknown
      summary?: unknown
    }
    usage?: {
      input_tokens?: number
      output_tokens?: number
      output_tokens_details?: {
        reasoning_tokens?: unknown
      }
    }
    status?: string
    incomplete_details?: { reason?: string }
  }

  const output = parsed.output ?? []
  const content = output
    .filter((item) => item.type === "message")
    .flatMap((item) => item.content ?? [])
    .filter((block) => block.type === "output_text" && typeof block.text === "string")
    .map((block) => block.text ?? "")
    .join("")
  const contentToolCalls = parseContentToolCallsFromText(content).map((toolCall, index) =>
    parsedContentToolCallToRequest(toolCall, `content_tool_call_${index}`),
  )

  const toolCalls = output
    .filter((item) => item.type === "function_call" && typeof item.call_id === "string" && typeof item.name === "string")
    .map((item) => ({
      id: item.call_id ?? "",
      type: "function" as const,
      function: {
        name: item.name ?? "",
        arguments:
          typeof item.arguments === "string" ? item.arguments : JSON.stringify(item.arguments ?? {}),
      },
    }))

  const thinkingBlocks: ThinkingBlock[] = output
    .filter((item) => item.type === "reasoning")
    .map((item) => {
      const summary = (item.summary ?? [])
        .map((part) => (typeof part.text === "string" ? part.text : ""))
        .join("")
      const text = typeof item.text === "string" ? item.text : ""
      return { type: "thinking" as const, thinking: summary || text }
    })

  if (thinkingBlocks.length === 0 && hasResponsesReasoning(parsed)) {
    thinkingBlocks.push({ type: "thinking", thinking: "" })
  }

  return {
    content: stripContentToolCallBlocks(content),
    toolCalls: [...toolCalls, ...contentToolCalls],
    ...(thinkingBlocks.length > 0 ? { thinkingBlocks } : {}),
    ...(normalizeUsage(parsed.usage?.input_tokens, parsed.usage?.output_tokens)
      ? { usage: normalizeUsage(parsed.usage?.input_tokens, parsed.usage?.output_tokens) }
      : {}),
    ...(parsed.status === "incomplete" && parsed.incomplete_details?.reason === "max_output_tokens"
      ? { finishReason: "length" as const }
      : toolCalls.length > 0
        ? { finishReason: "tool_calls" as const }
        : parsed.status === "completed" ? { finishReason: "stop" as const } : {}),
  }
}

function buildAnthropicProvider(config: LlmConfig, provider: ProviderDef): ProviderConfig {
  let thinkingEnabled = true
  return {
    url: buildProviderUrl(provider, "/v1/messages"),
    headers: {
      "Content-Type": JSON_CONTENT_TYPE,
      "x-api-key": getSelectedApiKey(config),
      "anthropic-version": "2023-06-01",
    },
    buildBody: (messages, options) => {
      thinkingEnabled = options?.reasoningMode !== "disabled"
      return buildAnthropicMessagesBody(config, messages, options)
    },
    parseStream: (line) => parseAnthropicLine(line, thinkingEnabled),
    parseResponse: parseAnthropicResponse,
  }
}

function buildResponsesProvider(config: LlmConfig, provider: ProviderDef): ProviderConfig {
  return {
    url: buildProviderUrl(provider, "/v1/responses"),
    headers: {
      "Content-Type": JSON_CONTENT_TYPE,
      Authorization: `Bearer ${getSelectedApiKey(config)}`,
    },
    buildBody: (messages, options) => buildResponsesBody(config, messages, options),
    parseStream: parseResponsesLine,
    parseResponse: parseResponsesResponse,
  }
}

function buildChatCompletionsProvider(config: LlmConfig, provider: ProviderDef): ProviderConfig {
  return {
    url: buildProviderUrl(provider, provider.chatPath ?? "/chat/completions"),
    headers: {
      "Content-Type": JSON_CONTENT_TYPE,
      Authorization: `Bearer ${getSelectedApiKey(config)}`,
    },
    buildBody: (messages, options) => buildChatCompletionsBody(config, messages, options),
    parseStream: parseChatCompletionsLine,
    parseResponse: parseChatCompletionsResponse,
  }
}

export function parseToolCallsFromResponse(payload: unknown): ToolCallRequest[] {
  const parsed = payload as { choices?: ResponseChoice[] }
  const toolCalls = parsed.choices?.[0]?.message?.tool_calls ?? []

  return toolCalls
    .filter((toolCall) => toolCall.id && toolCall.function?.name)
    .map((toolCall) => ({
      id: toolCall.id ?? "",
      type: "function",
      function: {
        name: toolCall.function?.name ?? "",
        arguments: toolCall.function?.arguments ?? "{}",
      },
    }))
}

export function getProviderConfig(config: LlmConfig): ProviderConfig {
  const provider = getProvider(config.selectedProvider)

  switch (provider.transport) {
    case "openai-responses":
      return buildResponsesProvider(config, provider)
    case "anthropic-messages":
      return buildAnthropicProvider(config, provider)
    case "openai-chat":
      return buildChatCompletionsProvider(config, provider)
  }
}
