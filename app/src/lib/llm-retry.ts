import {
  streamChat,
  type ChatMessage,
  type StreamCallbacks,
  type StreamChatOptions,
  type ThinkingBlock,
  type ToolCallRequest,
} from "@/lib/llm-client"
import { LlmContextBudgetExceededError } from "@/lib/llm-context-budget"
import { isAbortError } from "@/lib/app-error"
import type { LlmConfig } from "@/stores/app-store"

const MAX_ATTEMPTS = 3
const BASE_RETRY_DELAY_MS = 500

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function isRetryableLlmError(error: unknown): boolean {
  if (error instanceof LlmContextBudgetExceededError) return false
  if (isAbortError(error)) return false

  const message = errorMessage(error)
  if (/LOGIN_REQUIRED|WORKFLOW_UNAVAILABLE|INSUFFICIENT_BALANCE/i.test(message)) return false
  if (/^HTTP\s+40[13]\b/i.test(message)) return false

  return /UPSTREAM_FAILURE:/i.test(message)
    || /^HTTP\s+5\d\d\b/i.test(message)
    || /(?:^|\D)429(?:\D|$)/i.test(message)
    || /overloaded|rate[ _-]?limit/i.test(message)
}

function hasThinkingIncrement(blocks: ThinkingBlock[]): boolean {
  return blocks.some((block) => block.type === "redacted_thinking"
    ? block.data.length > 0
    : block.thinking.length > 0 || Boolean(block.signature))
}

function abortError(): DOMException {
  return new DOMException("Aborted", "AbortError")
}

async function waitForRetry(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw abortError()

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, delayMs)
    const onAbort = () => {
      clearTimeout(timeout)
      signal?.removeEventListener("abort", onAbort)
      reject(abortError())
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

export async function streamChatWithRetry(
  config: LlmConfig,
  messages: ChatMessage[],
  callbacks: StreamCallbacks,
  options: StreamChatOptions = {},
): Promise<void> {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    if (options.signal?.aborted) throw abortError()

    let deliveredIncrement = false
    let callbackError: Error | null = null
    const proxyCallbacks: StreamCallbacks = {
      onToken: (token) => {
        if (token) deliveredIncrement = true
        callbacks.onToken(token)
      },
      onThinkingBlocks: (blocks) => {
        if (hasThinkingIncrement(blocks)) deliveredIncrement = true
        callbacks.onThinkingBlocks?.(blocks)
      },
      onToolCallDelta: (call: ToolCallRequest) => {
        deliveredIncrement = true
        callbacks.onToolCallDelta?.(call)
      },
      onToolCalls: (calls) => {
        if (calls.length > 0) deliveredIncrement = true
        callbacks.onToolCalls?.(calls)
      },
      onFinishReason: callbacks.onFinishReason,
      onUsage: callbacks.onUsage,
      onNonFatalError: callbacks.onNonFatalError,
      onDone: callbacks.onDone,
      onError: (error) => {
        callbackError = error
      },
    }

    let thrownError: unknown
    try {
      // Each attempt deliberately re-enters streamChat so login state is re-asserted.
      await streamChat(config, messages, proxyCallbacks, options)
    } catch (error) {
      thrownError = error
    }

    const attemptError: unknown = thrownError ?? callbackError
    if (!attemptError) return

    const retry = !deliveredIncrement
      && attempt < MAX_ATTEMPTS
      && isRetryableLlmError(attemptError)
      && !options.signal?.aborted
    if (!retry) {
      if (thrownError !== undefined) {
        throw attemptError
      }
      callbacks.onError(attemptError instanceof Error ? attemptError : new Error(String(attemptError)))
      return
    }

    await waitForRetry(BASE_RETRY_DELAY_MS * 2 ** (attempt - 1), options.signal)
  }
}
