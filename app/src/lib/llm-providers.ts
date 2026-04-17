import type { LlmConfig } from "@/stores/app-store"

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
  toolChoice?: "auto" | "none"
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

function buildOpenAiBody(messages: ChatMessage[], options: BuildBodyOptions = {}): unknown {
  const body: Record<string, unknown> = { messages, stream: true }

  if (options.tools?.length) {
    body.tools = options.tools
  }

  if (options.toolChoice) {
    body.tool_choice = options.toolChoice
  }

  return body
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

    default: {
      const exhaustive: never = provider
      throw new Error(`Unknown provider: ${String(exhaustive)}`)
    }
  }
}
