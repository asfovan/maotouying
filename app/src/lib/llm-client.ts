import type { LlmConfig } from "@/stores/app-store"
import { listen } from "@tauri-apps/api/event"
import { cancelLlmStream, startLlmStream } from "@/commands/llm"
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
const DEFAULT_STREAM_TIMEOUT_MS = 15 * 60 * 1000

function parseLines(chunk: Uint8Array, buffer: string): [string[], string] {
  const text = buffer + DECODER.decode(chunk, { stream: true })
  const lines = text.split("\n")
  const remaining = lines.pop() ?? ""
  return [lines, remaining]
}

function parseTextChunk(chunk: string, buffer: string): [string[], string] {
  const text = buffer + chunk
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

interface TauriLlmStreamMetaPayload {
  requestId: string
  contentType: string
}

interface TauriLlmStreamChunkPayload {
  requestId: string
  bytes: number[]
}

interface TauriLlmStreamDonePayload {
  requestId: string
}

interface TauriLlmStreamErrorPayload {
  requestId: string
  message: string
}

interface StreamChatOptions extends BuildBodyOptions {
  signal?: AbortSignal
  timeoutMs?: number | null
}

function createStreamAbortSignal(
  signal?: AbortSignal,
  timeoutMs: number | null | undefined = DEFAULT_STREAM_TIMEOUT_MS,
) {
  if (!signal && timeoutMs == null) {
    return {
      signal: undefined,
      cleanup: () => {},
    }
  }

  const controller = new AbortController()
  let timeoutId: ReturnType<typeof setTimeout> | undefined

  const abortFromParent = () => controller.abort()

  if (signal?.aborted) {
    controller.abort()
  } else if (signal) {
    signal.addEventListener("abort", abortFromParent, { once: true })
  }

  if (typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0) {
    timeoutId = setTimeout(() => controller.abort(), timeoutMs)
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      if (timeoutId) {
        clearTimeout(timeoutId)
      }
      signal?.removeEventListener("abort", abortFromParent)
    },
  }
}

async function streamChatViaTauri(
  config: LlmConfig,
  providerConfig: ReturnType<typeof getProviderConfig>,
  messages: ChatMessage[],
  callbacks: StreamCallbacks,
  options: StreamChatOptions = {},
): Promise<void> {
  const { onToken, onToolCalls, onDone, onError } = callbacks
  const requestId = crypto.randomUUID()
  const pendingCalls = new Map<number, ToolCallRequest>()
  const requestBody = providerConfig.buildBody(messages, options)
  const decoder = new TextDecoder()
  let lineBuffer = ""
  let jsonBuffer = ""
  let contentType = ""
  let finishReason: "stop" | "tool_calls" | "length" | null = null
  let settled = false
  let resolveDone!: () => void
  const donePromise = new Promise<void>((resolve) => {
    resolveDone = resolve
  })

  const unlistenFns = await Promise.all([
    listen<TauriLlmStreamMetaPayload>("llm-stream-meta", (event) => {
      if (event.payload.requestId !== requestId || settled) {
        return
      }

      contentType = event.payload.contentType
    }),
    listen<TauriLlmStreamChunkPayload>("llm-stream-chunk", (event) => {
      if (event.payload.requestId !== requestId || settled) {
        return
      }

      const chunk = Uint8Array.from(event.payload.bytes)

      if (contentType.includes("application/json") && !contentType.includes("text/event-stream")) {
        jsonBuffer += decoder.decode(chunk, { stream: true })
        return
      }

      const [lines, remaining] = parseTextChunk(decoder.decode(chunk, { stream: true }), lineBuffer)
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
    }),
  ])

  const cleanup = async () => {
    while (unlistenFns.length > 0) {
      const unlisten = unlistenFns.pop()
      unlisten?.()
    }
    if (abortHandler) {
      options.signal?.removeEventListener("abort", abortHandler)
    }
  }

  const finalizeSuccess = async () => {
    if (settled) {
      return
    }
    settled = true
    await cleanup()

    if (contentType.includes("application/json") && !contentType.includes("text/event-stream")) {
      try {
        jsonBuffer += decoder.decode()
        const parsed = providerConfig.parseResponse(JSON.parse(jsonBuffer || "{}"))
        if (parsed.content) {
          onToken(parsed.content)
        }
        if (parsed.toolCalls.length > 0) {
          onToolCalls?.(parsed.toolCalls)
        }
        onDone()
      } catch (err) {
        onError(err instanceof Error ? err : new Error(String(err)))
      }
      resolveDone()
      return
    }

    const flushed = decoder.decode()
    if (flushed) {
      const [lines, remaining] = parseTextChunk(flushed, lineBuffer)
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

    if (lineBuffer.trim()) {
      finishReason = emitParsedEvent(
        providerConfig.parseStream(lineBuffer.trim()),
        pendingCalls,
        onToken,
      ) ?? finishReason
    }

    if ((finishReason === "tool_calls" || pendingCalls.size > 0) && pendingCalls.size > 0) {
      onToolCalls?.([...pendingCalls.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, call]) => call))
    }

    onDone()
    resolveDone()
  }

  const finalizeError = async (message: string) => {
    if (settled) {
      return
    }
    settled = true
    await cleanup()
    onError(new Error(message))
    resolveDone()
  }

  const doneUnlisten = await listen<TauriLlmStreamDonePayload>("llm-stream-done", (event) => {
    if (event.payload.requestId !== requestId || settled) {
      return
    }

    void finalizeSuccess()
  })
  unlistenFns.push(doneUnlisten)

  const errorUnlisten = await listen<TauriLlmStreamErrorPayload>("llm-stream-error", (event) => {
    if (event.payload.requestId !== requestId || settled) {
      return
    }

    void finalizeError(event.payload.message)
  })
  unlistenFns.push(errorUnlisten)

  const abortHandler = () => {
    if (settled) {
      return
    }

    settled = true
    void cancelLlmStream(requestId).catch(() => {})
    void cleanup().then(() => {
      onDone()
      resolveDone()
    })
  }

  if (options.signal?.aborted) {
    await cleanup()
    onDone()
    resolveDone()
    return
  }

  options.signal?.addEventListener("abort", abortHandler, { once: true })

  try {
    await startLlmStream({
      requestId,
      url: providerConfig.url,
      headers: providerConfig.headers,
      body: requestBody,
      timeoutMs: options.timeoutMs === undefined ? DEFAULT_STREAM_TIMEOUT_MS : options.timeoutMs,
    })
  } catch (err) {
    await finalizeError(err instanceof Error ? err.message : String(err))
  }

  await donePromise
}

export async function streamChat(
  config: LlmConfig,
  messages: ChatMessage[],
  callbacks: StreamCallbacks,
  options: StreamChatOptions = {},
): Promise<void> {
  const { onToken, onToolCalls, onDone, onError } = callbacks
  const providerConfig = getProviderConfig(config)

  if (config.provider === "zhenguoai") {
    await streamChatViaTauri(config, providerConfig, messages, callbacks, options)
    return
  }

  const { signal: combinedSignal, cleanup: cleanupTimeout } = createStreamAbortSignal(
    options.signal,
    options.timeoutMs === undefined ? DEFAULT_STREAM_TIMEOUT_MS : options.timeoutMs,
  )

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
    cleanupTimeout()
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
    cleanupTimeout()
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
    } finally {
      cleanupTimeout()
    }
  }

  if (!response.body) {
    cleanupTimeout()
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
    cleanupTimeout()
    reader.releaseLock()
  }
}
