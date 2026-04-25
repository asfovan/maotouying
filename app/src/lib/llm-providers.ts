import type { LlmConfig } from "@/stores/app-store"
import { ZHENGUO_ENDPOINT } from "@/lib/zhenguo-models"
import { getEffectiveZhenguoModel } from "@/lib/llm-config"

export interface ToolDefinition {
  type: "function"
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

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool"
  content: string
  tool_calls?: ToolCallRequest[]
  tool_call_id?: string
}

export type StreamEvent =
  | { type: "content"; delta: string }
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
  parseResponse: (payload: unknown) => { content: string; toolCalls: ToolCallRequest[] }
}

const JSON_CONTENT_TYPE = "application/json"

function normalizeFinishReason(reason: unknown): "stop" | "tool_calls" | "length" {
  if (reason === "tool_calls" || reason === "length") {
    return reason
  }

  return "stop"
}

function parseOpenAiLine(line: string): StreamEvent {
  if (!line.startsWith("data:")) return null

  const data = line.slice(5).trim()
  if (!data || data === "[DONE]") return null

  try {
    const parsed = JSON.parse(data) as {
      choices?: Array<{
        delta?: {
          content?: string
          tool_calls?: Array<{
            index: number
            id?: string
            function?: {
              name?: string
              arguments?: string
            }
          }>
        }
        finish_reason?: unknown
      }>
    }
    const choice = parsed.choices?.[0]
    if (!choice) return null

    if (choice.delta?.tool_calls?.length) {
      const toolCall = choice.delta.tool_calls[0]
      return {
        type: "tool_call",
        index: toolCall.index,
        id: toolCall.id,
        name: toolCall.function?.name,
        argumentsDelta: toolCall.function?.arguments,
      }
    }

    if (typeof choice.delta?.content === "string" && choice.delta.content.length > 0) {
      return { type: "content", delta: choice.delta.content }
    }

    if (choice.finish_reason) {
      return { type: "finish", reason: normalizeFinishReason(choice.finish_reason) }
    }

    return null
  } catch {
    return null
  }
}

function buildOpenAiBody(messages: ChatMessage[], options: BuildBodyOptions = {}): Record<string, unknown> {
  const body: Record<string, unknown> = { messages, stream: true }

  if (options.tools?.length) {
    body.tools = options.tools
  }

  if (options.toolChoice) {
    body.tool_choice = options.toolChoice
  }

  return body
}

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
  const model = getEffectiveZhenguoModel(config)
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

  if (config.zhenguoReasoningEffort === "high") {
    body.thinking = {
      type: "enabled",
      budget_tokens: 16000,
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
      }
      delta?: {
        type?: string
        text?: string
        partial_json?: string
        stop_reason?: unknown
      }
    }

    switch (parsed.type) {
      case "content_block_start": {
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

function parseAnthropicResponse(payload: unknown): { content: string; toolCalls: ToolCallRequest[] } {
  const parsed = payload as {
    content?: Array<{
      type?: string
      text?: string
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

  return { content, toolCalls }
}

function buildResponsesBody(
  config: LlmConfig,
  messages: ChatMessage[],
  options: BuildBodyOptions = {},
): Record<string, unknown> {
  const model = getEffectiveZhenguoModel(config)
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
    reasoning: { effort: config.zhenguoReasoningEffort },
    input,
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
      delta?: string
      item?: {
        type?: string
        call_id?: string
        name?: string
      }
      response?: {
        status?: string
        incomplete_details?: {
          reason?: string
        }
      }
    }

    switch (parsed.type) {
      case "response.output_item.added":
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

function parseResponsesResponse(payload: unknown): { content: string; toolCalls: ToolCallRequest[] } {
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
    }>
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

  return { content, toolCalls }
}

function buildZhenguoClaudeProvider(config: LlmConfig): ProviderConfig {
  return {
    url: `${ZHENGUO_ENDPOINT}/v1/messages`,
    headers: {
      "Content-Type": JSON_CONTENT_TYPE,
      Authorization: `Bearer ${config.zhenguoClaudeApiKey}`,
      "anthropic-version": "2023-06-01",
    },
    buildBody: (messages, options) => buildAnthropicMessagesBody(config, messages, options),
    parseStream: parseAnthropicLine,
    parseResponse: parseAnthropicResponse,
  }
}

function buildZhenguoOpenAiProvider(config: LlmConfig): ProviderConfig {
  return {
    url: `${ZHENGUO_ENDPOINT}/v1/responses`,
    headers: {
      "Content-Type": JSON_CONTENT_TYPE,
      Authorization: `Bearer ${config.zhenguoOpenaiApiKey}`,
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

function parseContentFromResponse(payload: unknown): string {
  const parsed = payload as { choices?: ResponseChoice[] }
  const content = parsed.choices?.[0]?.message?.content
  return typeof content === "string" ? content : ""
}

function parseOpenAiResponse(payload: unknown): { content: string; toolCalls: ToolCallRequest[] } {
  return {
    content: parseContentFromResponse(payload),
    toolCalls: parseToolCallsFromResponse(payload),
  }
}

export function getProviderConfig(config: LlmConfig): ProviderConfig {
  const { provider, apiKey, model, customEndpoint } = config

  switch (provider) {
    case "minimax":
      return {
        url: "https://api.minimax.io/v1/chat/completions",
        headers: {
          "Content-Type": JSON_CONTENT_TYPE,
          Authorization: `Bearer ${apiKey}`,
        },
        buildBody: (messages, options) => ({
          ...buildOpenAiBody(messages, options),
          model,
          temperature: 1.0,
        }),
        parseStream: parseOpenAiLine,
        parseResponse: parseOpenAiResponse,
      }

    case "custom":
      return {
        url: `${customEndpoint}/chat/completions`,
        headers: {
          "Content-Type": JSON_CONTENT_TYPE,
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        buildBody: (messages, options) => ({
          ...buildOpenAiBody(messages, options),
          model,
        }),
        parseStream: parseOpenAiLine,
        parseResponse: parseOpenAiResponse,
      }

    case "zhenguoai":
      return config.zhenguoChannel === "openai"
        ? buildZhenguoOpenAiProvider(config)
        : buildZhenguoClaudeProvider(config)

    default: {
      const exhaustive: never = provider
      throw new Error(`Unknown provider: ${String(exhaustive)}`)
    }
  }
}
