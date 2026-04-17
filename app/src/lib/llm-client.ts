import type { LlmConfig } from "@/stores/app-store"
import {
  getProviderConfig,
  type BuildBodyOptions,
  type ChatMessage,
  type StreamEvent,
  type ToolCallRequest,
} from "./llm-providers"

export type { ChatMessage, ToolCallRequest, ToolDefinition } from "./llm-providers"

export interface StreamCallbacks {
  onToken: (token: string) => void
  onToolCalls?: (calls: ToolCallRequest[]) => void
  onDone: () => void
  onError: (error: Error) => void
}

const DECODER = new TextDecoder()

function parseLines(chunk: Uint8Array, buffer: string): [string[], string] {
  const text = buffer + DECODER.decode(chunk, { stream: true })
  const lines = text.split("\n")
  const remaining = lines.pop() ?? ""
  return [lines, remaining]
}

function mergeToolCallDelta(
  pendingCalls: Map<number, ToolCallRequest>,
  event: Extract<StreamEvent, { type: "tool_call" }>,
): void {
  const current = pendingCalls.get(event.index) ?? {
    id: event.id ?? `tool_call_${event.index}`,
    type: "function" as const,
    function: {
      name: event.name ?? "",
      arguments: "",
    },
  }

  if (event.id) {
    current.id = event.id
  }
  if (event.name) {
    current.function.name = event.name
  }
  if (event.argumentsDelta) {
    current.function.arguments += event.argumentsDelta
  }

  pendingCalls.set(event.index, current)
}

function emitParsedEvent(
  event: StreamEvent,
  pendingCalls: Map<number, ToolCallRequest>,
  onToken: (token: string) => void,
): "stop" | "tool_calls" | "length" | null {
  if (!event) {
    return null
  }

  switch (event.type) {
    case "content":
      onToken(event.delta)
      return null
    case "tool_call":
      mergeToolCallDelta(pendingCalls, event)
      return null
    case "finish":
      return event.reason
    default:
      return null
  }
}

export async function streamChat(
  config: LlmConfig,
  messages: ChatMessage[],
  callbacks: StreamCallbacks,
  options: BuildBodyOptions & { signal?: AbortSignal } = {},
): Promise<void> {
  const { onToken, onToolCalls, onDone, onError } = callbacks
  const providerConfig = getProviderConfig(config)

  const timeoutMs = 15 * 60 * 1000
  let combinedSignal = options.signal
  let timeoutController: AbortController | undefined

  if (typeof AbortSignal.timeout === "function") {
    timeoutController = new AbortController()
    const timeoutId = setTimeout(() => timeoutController?.abort(), timeoutMs)

    if (options.signal) {
      options.signal.addEventListener("abort", () => {
        clearTimeout(timeoutId)
        timeoutController?.abort()
      })
    }

    combinedSignal = timeoutController.signal
  }

  let response: Response
  try {
    response = await fetch(providerConfig.url, {
      method: "POST",
      headers: providerConfig.headers,
      body: JSON.stringify(providerConfig.buildBody(messages, options)),
      signal: combinedSignal,
      // @ts-ignore keepalive is a useful hint for Tauri webview
      keepalive: false,
    })
  } catch (err) {
    if (err instanceof Error && (err.name === "AbortError" || err.message === "Load failed")) {
      if (options.signal?.aborted) {
        onDone()
        return
      }
      onError(new Error("Request timed out or network error. The model may need more time — try again or use a faster model."))
      return
    }
    onError(err instanceof Error ? err : new Error(String(err)))
    return
  }

  if (!response.ok) {
    let errorDetail = `HTTP ${response.status}: ${response.statusText}`
    try {
      const body = await response.text()
      if (body) errorDetail += ` — ${body}`
    } catch {
      // ignore body read failure
    }
    onError(new Error(errorDetail))
    return
  }

  const contentType = response.headers.get("content-type") ?? ""
  if (contentType.includes("application/json") && !contentType.includes("text/event-stream")) {
    try {
      const payload = await response.json()
      const parsed = providerConfig.parseResponse(payload)
      if (parsed.content) {
        onToken(parsed.content)
      }
      if (parsed.toolCalls.length > 0) {
        onToolCalls?.(parsed.toolCalls)
      }
      onDone()
      return
    } catch (err) {
      onError(err instanceof Error ? err : new Error(String(err)))
      return
    }
  }

  if (!response.body) {
    onError(new Error("Response body is null"))
    return
  }

  const reader = response.body.getReader()
  const pendingCalls = new Map<number, ToolCallRequest>()
  let lineBuffer = ""
  let finishReason: "stop" | "tool_calls" | "length" | null = null

  try {
    while (true) {
      const { done, value } = await reader.read()

      if (done) {
        if (lineBuffer.trim()) {
          finishReason = emitParsedEvent(
            providerConfig.parseStream(lineBuffer.trim()),
            pendingCalls,
            onToken,
          ) ?? finishReason
        }
        break
      }

      const [lines, remaining] = parseLines(value, lineBuffer)
      lineBuffer = remaining

      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed) continue
        finishReason = emitParsedEvent(
          providerConfig.parseStream(trimmed),
          pendingCalls,
          onToken,
        ) ?? finishReason
      }
    }

    if ((finishReason === "tool_calls" || pendingCalls.size > 0) && pendingCalls.size > 0) {
      onToolCalls?.([...pendingCalls.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, call]) => call))
    }

    onDone()
  } catch (err) {
    if (err instanceof Error && (err.name === "AbortError" || options.signal?.aborted)) {
      onDone()
      return
    }
    if (err instanceof Error && err.message === "Load failed") {
      onError(new Error("Connection lost during streaming. Try again."))
      return
    }
    onError(err instanceof Error ? err : new Error(String(err)))
  } finally {
    reader.releaseLock()
  }
}
