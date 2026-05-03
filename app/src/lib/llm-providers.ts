import type { LlmConfig, ThinkingLevel } from "@/stores/app-store"
import { UNIFIED_ENDPOINT, normalizeModel } from "@/lib/zhenguo-models"

// AGENTS.md 明确要求所有 LLM provider 统一经 api.zhenguo.ai 中转；不要在这里开放任意 baseURL。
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
  | null

export interface BuildBodyOptions {
  toolChoice?: "auto" | "none" | "required"
  tools?: ToolDefinition[]
}

interface ResponseChoice {
  message?: {
    content?: string | null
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

interface ProviderConfig {
  url: string
  headers: Record<string, string>
  buildBody: (messages: ChatMessage[], options?: BuildBodyOptions) => unknown
  parseStream: (line: string) => StreamEvent
  parseResponse: (payload: unknown) => {
    content: string
    toolCalls: ToolCallRequest[]
    thinkingBlocks?: ThinkingBlock[]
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

function buildAnthropicMessagesBody(
  config: LlmConfig,
  messages: ChatMessage[],
  options: BuildBodyOptions = {},
): Record<string, unknown> {
  const model = normalizeModel(config.selectedProvider, config.selectedModel)
  const systemParts: string[] = []
  const anthropicMessages: Array<{ role: "user" | "assistant"; content: Array<Record<string, unknown>> }> = []
  let pendingToolResults: Array<Record<string, unknown>> = []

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
        systemParts.push(message.content)
      }
      continue
    }

    if (message.role === "tool") {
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

  const thinkingOn = thinkingActive(config.thinkingLevel)
  const body: Record<string, unknown> = {
    model,
    max_tokens: Math.min(Math.max(Math.floor(config.maxContextSize / 8), 4096), 32000),
    stream: true,
    messages: anthropicMessages,
  }

  if (systemParts.length > 0) {
    body.system = systemParts.join("\n\n")
  }

  if (options.tools?.length) {
    body.tools = options.tools.map((tool) => ({
      name: tool.function.name,
      description: tool.function.description,
      input_schema: tool.function.parameters,
    }))
  }

  if (options.toolChoice && options.tools?.length) {
    body.tool_choice = {
      type: options.toolChoice === "required" ? "any" : options.toolChoice,
    }
  }

  if (thinkingOn) {
    body.thinking = { type: "enabled" }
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

function parseAnthropicLine(line: string): StreamEvent {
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
    }

    switch (parsed.type) {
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
      case "message_delta":
        if (parsed.delta && "stop_reason" in parsed.delta) {
          return {
            type: "finish",
            reason: mapAnthropicStopReason(parsed.delta.stop_reason),
          }
        }
        return null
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

  for (const message of messages) {
    if (message.role === "system") {
      if (message.content) {
        systemParts.push(message.content)
      }
      continue
    }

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
    input,
  }

  if (thinkingActive(config.thinkingLevel)) {
    body.reasoning = { effort: config.thinkingLevel, summary: "auto" }
  }

  if (systemParts.length > 0) {
    body.instructions = systemParts.join("\n\n")
  }

  if (options.tools?.length) {
    body.tools = options.tools.map((tool) => ({
      type: "function",
      name: tool.function.name,
      description: tool.function.description,
      parameters: tool.function.parameters,
    }))
  }

  if (options.toolChoice) {
    body.tool_choice = options.toolChoice
  }

  return body
}

function parseResponsesLine(line: string): StreamEvent {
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
        reasoning?: {
          effort?: unknown
          summary?: unknown
        }
        usage?: {
          output_tokens_details?: {
            reasoning_tokens?: unknown
          }
        }
        incomplete_details?: {
          reason?: string
        }
      }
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
        return {
          type: "finish",
          reason:
            parsed.response?.status === "incomplete" &&
            parsed.response.incomplete_details?.reason === "max_output_tokens"
              ? "length"
              : "stop",
        }
      default:
        return null
    }
  } catch {
    return null
  }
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
      output_tokens_details?: {
        reasoning_tokens?: unknown
      }
    }
  }

  const output = parsed.output ?? []
  const content = output
    .filter((item) => item.type === "message")
    .flatMap((item) => item.content ?? [])
    .filter((block) => block.type === "output_text" && typeof block.text === "string")
    .map((block) => block.text ?? "")
    .join("")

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
    content,
    toolCalls,
    ...(thinkingBlocks.length > 0 ? { thinkingBlocks } : {}),
  }
}

function normalizeEndpoint(endpoint: string): string {
  return (endpoint.trim() || UNIFIED_ENDPOINT).replace(/\/+$/, "")
}

function buildAnthropicProvider(config: LlmConfig): ProviderConfig {
  return {
    url: `${normalizeEndpoint(config.endpoint)}/v1/messages`,
    headers: {
      "Content-Type": JSON_CONTENT_TYPE,
      "x-api-key": config.apiKey,
      "anthropic-version": "2023-06-01",
    },
    buildBody: (messages, options) => buildAnthropicMessagesBody(config, messages, options),
    parseStream: parseAnthropicLine,
    parseResponse: parseAnthropicResponse,
  }
}

function buildResponsesProvider(config: LlmConfig): ProviderConfig {
  return {
    url: `${normalizeEndpoint(config.endpoint)}/v1/responses`,
    headers: {
      "Content-Type": JSON_CONTENT_TYPE,
      Authorization: `Bearer ${config.apiKey}`,
    },
    buildBody: (messages, options) => buildResponsesBody(config, messages, options),
    parseStream: parseResponsesLine,
    parseResponse: parseResponsesResponse,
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
  return config.selectedProvider === "openai"
    ? buildResponsesProvider(config)
    : buildAnthropicProvider(config)
}
