import type { LlmConfig } from "@/stores/app-store"
import { listen } from "@tauri-apps/api/event"
import { cancelLlmStream, startLlmStream } from "@/commands/llm"
import { syncManagedGatewayKeyFromAccount } from "@/lib/account-key-sync"
import { UNIFIED_ENDPOINT } from "@/lib/zhenguo-models"
import {
  getProviderConfig,
  type BuildBodyOptions,
  type ChatMessage,
  type LlmUsage,
  type StreamEvent,
  type ThinkingBlock,
  type ToolCallRequest,
} from "./llm-providers"
import {
  parsedContentToolCallToRequest,
  StreamingContentToolCallExtractor,
  type ParsedContentToolCall,
} from "@/lib/content-tool-call-parser"
import { assertChatRequestFitsContext } from "@/lib/llm-context-budget"
import { assertLlmAccess, normalizeLlmAccessError } from "@/lib/llm-access"

export type { ChatMessage, LlmUsage, ThinkingBlock, ToolCallRequest, ToolDefinition } from "./llm-providers"

export interface StreamCallbacks {
  onToken: (token: string) => void
  onThinkingBlocks?: (blocks: ThinkingBlock[]) => void
  onToolCallDelta?: (call: ToolCallRequest) => void
  onToolCalls?: (calls: ToolCallRequest[]) => void
  onFinishReason?: (reason: "stop" | "tool_calls" | "length") => void
  onUsage?: (usage: LlmUsage) => void
  onNonFatalError?: (error: Error) => void
  onDone: () => void
  onError: (error: Error) => void
}

const DEFAULT_STREAM_TIMEOUT_MS = 15 * 60 * 1000
export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 90_000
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

function refreshBalanceAfterInsufficientResponse(url: string, message: string): void {
  if (!url.startsWith(ZHENGUO_GATEWAY_URL_PREFIX) || !/INSUFFICIENT_BALANCE/i.test(message)) {
    return
  }

  void import("@/stores/auth-store")
    .then(({ useAuthStore }) => useAuthStore.getState().refreshProfile({
      silent: true,
      force: true,
    }))
    .catch(() => {
      // Keep the original LLM error as the visible result.
    })
}

async function tryRotateKeyFromRemote(): Promise<boolean> {
  if (remoteKeyRotation) {
    return remoteKeyRotation
  }

  remoteKeyRotation = import("@/stores/auth-store").then(({ useAuthStore }) => {
    const userId = useAuthStore.getState().user?.id
    if (!userId) return false
    return syncManagedGatewayKeyFromAccount(userId, {
      rotatedSource: "remote",
      requireChanged: true,
      isCurrent: () => useAuthStore.getState().user?.id === userId,
    })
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

function getKnownToolNames(tools: BuildBodyOptions["tools"]): Set<string> {
  return new Set((tools ?? []).map((tool) => tool.function.name))
}

function getKnownToolParameterNames(tools: BuildBodyOptions["tools"]): Set<string> {
  const names = new Set<string>()
  for (const tool of tools ?? []) {
    for (const name of Object.keys(tool.function.parameters.properties)) {
      names.add(name)
    }
  }
  return names
}

function shouldDropStructuredToolCall(
  call: ToolCallRequest,
  knownToolNames: Set<string>,
  knownParameterNames: Set<string>,
): boolean {
  const name = call.function.name.trim()
  if (!name) {
    return true
  }

  return knownToolNames.size > 0 && !knownToolNames.has(name) && knownParameterNames.has(name)
}

function filterStructuredToolCalls(
  calls: ToolCallRequest[],
  tools: BuildBodyOptions["tools"],
): ToolCallRequest[] {
  if (!tools?.length) {
    return calls.filter((call) => call.function.name.trim())
  }

  const knownToolNames = getKnownToolNames(tools)
  const knownParameterNames = getKnownToolParameterNames(tools)
  return calls.filter((call) => !shouldDropStructuredToolCall(call, knownToolNames, knownParameterNames))
}

function emitParsedEvent(
  event: StreamEvent,
  pendingCalls: Map<number, ToolCallRequest>,
  pendingThinkingBlocks: Map<number, ThinkingBlock>,
  onContentDelta: (delta: string) => void,
  onToolCallDelta?: (call: ToolCallRequest) => void,
  onThinkingBlocks?: (blocks: ThinkingBlock[]) => void,
):
  | { type: "finish"; reason: "stop" | "tool_calls" | "length" }
  | { type: "error"; message: string }
  | { type: "usage"; usage: LlmUsage }
  | null {
  if (!event) {
    return null
  }

  switch (event.type) {
    case "content":
      onContentDelta(event.delta)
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
      return event
    case "error":
      return event
    case "usage":
      return {
        type: "usage",
        usage: {
          inputTokens: event.inputTokens,
          outputTokens: event.outputTokens,
        },
      }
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
  bytes: string
}

interface TauriLlmStreamDonePayload {
  requestId: string
}

interface TauriLlmStreamErrorPayload {
  requestId: string
  message: string
}

export interface StreamChatOptions extends BuildBodyOptions {
  signal?: AbortSignal
  timeoutMs?: number | null
  idleTimeoutMs?: number | null
}

export function decodeLlmStreamBase64(encoded: string): Uint8Array {
  if (!encoded) return new Uint8Array()
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

async function streamChatViaTauri(
  providerConfig: ReturnType<typeof getProviderConfig>,
  messages: ChatMessage[],
  callbacks: StreamCallbacks,
  options: StreamChatOptions = {},
): Promise<void> {
  const {
    onToken,
    onToolCalls,
    onFinishReason,
    onUsage,
    onNonFatalError,
    onDone,
    onError,
  } = callbacks
  const { onThinkingBlocks, onToolCallDelta } = callbacks
  const requestId = crypto.randomUUID()
  const pendingCalls = new Map<number, ToolCallRequest>()
  const pendingThinkingBlocks = new Map<number, ThinkingBlock>()
  const requestBody = providerConfig.buildBody(messages, options)
  const decoder = new TextDecoder()
  const contentToolExtractor = new StreamingContentToolCallExtractor(options.tools)
  let lineBuffer = ""
  let jsonBuffer = ""
  let contentType = ""
  let finishReason: "stop" | "tool_calls" | "length" | null = null
  let streamErrorMessage: string | null = null
  let deliveredContent = false
  let nextContentToolCallIndex = 0
  let settled = false
  let resolveDone!: () => void
  const donePromise = new Promise<void>((resolve) => {
    resolveDone = resolve
  })

  const addContentToolCalls = (calls: ParsedContentToolCall[]) => {
    for (const parsedCall of calls) {
      const index = Number.MAX_SAFE_INTEGER - 1000 + nextContentToolCallIndex
      const call = parsedContentToolCallToRequest(
        parsedCall,
        `content_tool_call_${requestId}_${nextContentToolCallIndex}`,
      )
      nextContentToolCallIndex += 1
      pendingCalls.set(index, call)
      onToolCallDelta?.(cloneToolCall(call))
    }
  }

  const handleContentDelta = (delta: string) => {
    const extracted = contentToolExtractor.process(delta)
    if (extracted.contentDelta) {
      deliveredContent = true
      onToken(extracted.contentDelta)
    }
    addContentToolCalls(extracted.toolCalls)
  }

  const flushContentToolExtractor = () => {
    const extracted = contentToolExtractor.finish()
    if (extracted.contentDelta) {
      deliveredContent = true
      onToken(extracted.contentDelta)
    }
    addContentToolCalls(extracted.toolCalls)
  }

  const handleParsedEvent = (parsed: StreamEvent | StreamEvent[] | null) => {
    if (streamErrorMessage) {
      return
    }
    const events = parsed ? (Array.isArray(parsed) ? parsed : [parsed]) : []
    for (const event of events) {
      const terminal = emitParsedEvent(
        event,
        pendingCalls,
        pendingThinkingBlocks,
        handleContentDelta,
        onToolCallDelta,
        onThinkingBlocks,
      )
      if (terminal?.type === "finish") {
        finishReason = terminal.reason
      } else if (terminal?.type === "error") {
        streamErrorMessage = terminal.message
        break
      } else if (terminal?.type === "usage") {
        onUsage?.(terminal.usage)
      }
    }
  }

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

      // IPC carries raw network response bytes as base64; this is not image-file handling.
      const chunk = decodeLlmStreamBase64(event.payload.bytes)

      if (contentType.includes("application/json") && !contentType.includes("text/event-stream")) {
        jsonBuffer += decoder.decode(chunk, { stream: true })
        return
      }

      const [lines, remaining] = parseTextChunk(decoder.decode(chunk, { stream: true }), lineBuffer)
      lineBuffer = remaining

      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed) continue
        handleParsedEvent(providerConfig.parseStream(trimmed))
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

  const reportFinalError = async (message: string) => {
    refreshBalanceAfterInsufficientResponse(providerConfig.url, message)
    if (shouldTryRemoteKeyRotation(providerConfig.url, message) && await tryRotateKeyFromRemote()) {
      onError(new KeyRotatedError())
      return
    }
    const error = new Error(message)
    onError(normalizeLlmAccessError(error) ?? error)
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
          deliveredContent = true
          onToken(parsed.content)
        }
        if (parsed.thinkingBlocks?.length) {
          onThinkingBlocks?.(parsed.thinkingBlocks)
        }
        if (parsed.usage) {
          onUsage?.(parsed.usage)
        }
        if (parsed.finishReason) {
          onFinishReason?.(parsed.finishReason)
        }
        const toolCalls = filterStructuredToolCalls(parsed.toolCalls, options.tools)
        if (toolCalls.length > 0) {
          onToolCalls?.(toolCalls)
        }
        if (!deliveredContent && toolCalls.length === 0) {
          await reportFinalError("LLM 未返回可用内容，请重试")
          resolveDone()
          return
        }
        onDone()
      } catch (err) {
        await reportFinalError(err instanceof Error ? err.message : String(err))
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
        handleParsedEvent(providerConfig.parseStream(trimmed))
      }
    }

    if (lineBuffer.trim()) {
      handleParsedEvent(providerConfig.parseStream(lineBuffer.trim()))
    }

    flushContentToolExtractor()

    if (streamErrorMessage) {
      if (deliveredContent) {
        onNonFatalError?.(new Error(streamErrorMessage))
        onFinishReason?.("stop")
        onDone()
        resolveDone()
        return
      }
      await reportFinalError(streamErrorMessage)
      resolveDone()
      return
    }

    if (pendingThinkingBlocks.size > 0) {
      onThinkingBlocks?.(getSortedThinkingBlocks(pendingThinkingBlocks))
    }

    const calls = pendingCalls.size > 0
      ? filterStructuredToolCalls([...pendingCalls.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, call]) => call), options.tools)
      : []

    if (!finishReason) {
      await reportFinalError("LLM 连接在响应完成前结束，请重试")
      resolveDone()
      return
    }

    if (!deliveredContent && calls.length === 0) {
      await reportFinalError("LLM 未返回可用内容，请重试")
      resolveDone()
      return
    }

    if (calls.length > 0) {
      onToolCalls?.(calls)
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
    await reportFinalError(message)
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
      idleTimeoutMs: options.idleTimeoutMs === undefined
        ? DEFAULT_STREAM_IDLE_TIMEOUT_MS
        : options.idleTimeoutMs,
    })
    if (options.signal?.aborted && !settled) {
      abortHandler()
    }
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
  assertLlmAccess()
  assertChatRequestFitsContext(config, messages, options.tools)
  const providerConfig = getProviderConfig(config)
  await streamChatViaTauri(providerConfig, messages, callbacks, options)
}
