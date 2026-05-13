import type { LlmConfig } from "@/stores/app-store"
import { listen } from "@tauri-apps/api/event"
import { cancelLlmStream, startLlmStream } from "@/commands/llm"
import { syncManagedGatewayKeyFromAccount } from "@/lib/account-key-sync"
import { UNIFIED_ENDPOINT } from "@/lib/zhenguo-models"
import {
  getProviderConfig,
  type BuildBodyOptions,
  type ChatMessage,
  type StreamEvent,
  type ThinkingBlock,
  type ToolCallRequest,
} from "./llm-providers"

export type { ChatMessage, ThinkingBlock, ToolCallRequest, ToolDefinition } from "./llm-providers"

export interface StreamCallbacks {
  onToken: (token: string) => void
  onThinkingBlocks?: (blocks: ThinkingBlock[]) => void
  onToolCallDelta?: (call: ToolCallRequest) => void
  onToolCalls?: (calls: ToolCallRequest[]) => void
  onFinishReason?: (reason: "stop" | "tool_calls" | "length") => void
  onDone: () => void
  onError: (error: Error) => void
}

const DEFAULT_STREAM_TIMEOUT_MS = 15 * 60 * 1000
const ZHENGUO_GATEWAY_URL_PREFIX = `${UNIFIED_ENDPOINT}/`
const KEY_ROTATED_REMOTE_MESSAGE = "API Key 已在其他设备更新,已自动同步,请重新发送"
let remoteKeyRotation: Promise<boolean> | null = null

export class KeyRotatedError extends Error {
  code = "KEY_ROTATED_REMOTE"

  constructor(message = KEY_ROTATED_REMOTE_MESSAGE) {
    super(message)
    this.name = "KeyRotatedError"
  }
}

function getHttpStatusFromLlmError(message: string): number | null {
  const match = message.match(/^HTTP\s+(\d{3})\b/i)
  if (!match) {
    return null
  }
  return Number.parseInt(match[1], 10)
}

function shouldTryRemoteKeyRotation(url: string, message: string): boolean {
  return url.startsWith(ZHENGUO_GATEWAY_URL_PREFIX) && getHttpStatusFromLlmError(message) === 401
}

async function tryRotateKeyFromRemote(): Promise<boolean> {
  if (remoteKeyRotation) {
    return remoteKeyRotation
  }

  remoteKeyRotation = syncManagedGatewayKeyFromAccount({
    rotatedSource: "remote",
    requireChanged: true,
  })
    .catch(() => false)
    .finally(() => {
      remoteKeyRotation = null
    })

  return remoteKeyRotation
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

function mergeThinkingDelta(
  pendingBlocks: Map<number, ThinkingBlock>,
  event: Extract<StreamEvent, { type: "thinking" }>,
): void {
  const current = pendingBlocks.get(event.index) ?? event.block ?? {
    type: "thinking",
    thinking: "",
  }

  if (event.block) {
    pendingBlocks.set(event.index, event.block)
    return
  }

  if (current.type !== "thinking") {
    pendingBlocks.set(event.index, current)
    return
  }

  if (event.thinkingDelta) {
    current.thinking += event.thinkingDelta
  }
  if (event.signatureDelta) {
    current.signature = `${current.signature ?? ""}${event.signatureDelta}`
  }

  pendingBlocks.set(event.index, current)
}

function getSortedThinkingBlocks(pendingBlocks: Map<number, ThinkingBlock>): ThinkingBlock[] {
  return [...pendingBlocks.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, block]) => block)
}

function cloneToolCall(call: ToolCallRequest): ToolCallRequest {
  return {
    id: call.id,
    type: call.type,
    function: {
      name: call.function.name,
      arguments: call.function.arguments,
    },
  }
}

function emitParsedEvent(
  event: StreamEvent,
  pendingCalls: Map<number, ToolCallRequest>,
  pendingThinkingBlocks: Map<number, ThinkingBlock>,
  onToken: (token: string) => void,
  onToolCallDelta?: (call: ToolCallRequest) => void,
  onThinkingBlocks?: (blocks: ThinkingBlock[]) => void,
): "stop" | "tool_calls" | "length" | null {
  if (!event) {
    return null
  }

  switch (event.type) {
    case "content":
      onToken(event.delta)
      return null
    case "thinking":
      mergeThinkingDelta(pendingThinkingBlocks, event)
      if (pendingThinkingBlocks.size > 0) {
        onThinkingBlocks?.(getSortedThinkingBlocks(pendingThinkingBlocks))
      }
      return null
    case "tool_call":
      mergeToolCallDelta(pendingCalls, event)
      {
        const call = pendingCalls.get(event.index)
        if (call?.function.name) {
          onToolCallDelta?.(cloneToolCall(call))
        }
      }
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

async function streamChatViaTauri(
  providerConfig: ReturnType<typeof getProviderConfig>,
  messages: ChatMessage[],
  callbacks: StreamCallbacks,
  options: StreamChatOptions = {},
): Promise<void> {
  const { onToken, onToolCalls, onFinishReason, onDone, onError } = callbacks
  const { onThinkingBlocks, onToolCallDelta } = callbacks
  const requestId = crypto.randomUUID()
  const pendingCalls = new Map<number, ToolCallRequest>()
  const pendingThinkingBlocks = new Map<number, ThinkingBlock>()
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
          pendingThinkingBlocks,
          onToken,
          onToolCallDelta,
          onThinkingBlocks,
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
        if (parsed.thinkingBlocks?.length) {
          onThinkingBlocks?.(parsed.thinkingBlocks)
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
          pendingThinkingBlocks,
          onToken,
          onToolCallDelta,
          onThinkingBlocks,
        ) ?? finishReason
      }
    }

    if (lineBuffer.trim()) {
      finishReason = emitParsedEvent(
        providerConfig.parseStream(lineBuffer.trim()),
        pendingCalls,
        pendingThinkingBlocks,
        onToken,
        onToolCallDelta,
        onThinkingBlocks,
      ) ?? finishReason
    }

    if (pendingThinkingBlocks.size > 0) {
      onThinkingBlocks?.(getSortedThinkingBlocks(pendingThinkingBlocks))
    }

    if ((finishReason === "tool_calls" || pendingCalls.size > 0) && pendingCalls.size > 0) {
      onToolCalls?.([...pendingCalls.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, call]) => call))
    }

    if (finishReason) {
      onFinishReason?.(finishReason)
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
    if (shouldTryRemoteKeyRotation(providerConfig.url, message) && await tryRotateKeyFromRemote()) {
      onError(new KeyRotatedError())
      resolveDone()
      return
    }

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
  const providerConfig = getProviderConfig(config)
  await streamChatViaTauri(providerConfig, messages, callbacks, options)
}
