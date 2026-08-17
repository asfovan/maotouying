import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { streamChat } from "@/lib/llm-client"
import { isRetryableLlmError, streamChatWithRetry } from "@/lib/llm-retry"
import { LlmContextBudgetExceededError } from "@/lib/llm-context-budget"
import { DEFAULT_LLM_CONFIG } from "@/stores/app-store"

vi.mock("@/lib/llm-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/llm-client")>("@/lib/llm-client")
  return { ...actual, streamChat: vi.fn() }
})

const config = DEFAULT_LLM_CONFIG
const callbacks = () => ({
  onToken: vi.fn(),
  onDone: vi.fn(),
  onError: vi.fn(),
})

describe("llm retry", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(streamChat).mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("retries a retryable zero-increment failure and then succeeds", async () => {
    vi.mocked(streamChat)
      .mockImplementationOnce(async (_config, _messages, attemptCallbacks) => {
        attemptCallbacks.onError(new Error("UPSTREAM_FAILURE: overloaded"))
      })
      .mockImplementationOnce(async (_config, _messages, attemptCallbacks) => {
        attemptCallbacks.onToken("ok")
        attemptCallbacks.onDone()
      })
    const handlers = callbacks()
    const promise = streamChatWithRetry(config, [{ role: "user", content: "test" }], handlers)

    await vi.advanceTimersByTimeAsync(500)
    await expect(promise).resolves.toBeUndefined()
    expect(streamChat).toHaveBeenCalledTimes(2)
    expect(handlers.onToken).toHaveBeenCalledWith("ok")
    expect(handlers.onError).not.toHaveBeenCalled()
  })

  it("does not retry login errors", async () => {
    vi.mocked(streamChat).mockRejectedValue(new Error("LOGIN_REQUIRED: login required"))
    const handlers = callbacks()

    await expect(streamChatWithRetry(
      config,
      [{ role: "user", content: "test" }],
      handlers,
    )).rejects.toThrow("LOGIN_REQUIRED")
    expect(streamChat).toHaveBeenCalledOnce()
  })

  it("does not retry after delivering a token", async () => {
    vi.mocked(streamChat).mockImplementation(async (_config, _messages, attemptCallbacks) => {
      attemptCallbacks.onToken("partial")
      attemptCallbacks.onError(new Error("UPSTREAM_FAILURE: disconnected"))
    })
    const handlers = callbacks()

    await expect(streamChatWithRetry(
      config,
      [{ role: "user", content: "test" }],
      handlers,
    )).resolves.toBeUndefined()
    expect(streamChat).toHaveBeenCalledOnce()
    expect(handlers.onError).toHaveBeenCalledWith(expect.objectContaining({
      message: "UPSTREAM_FAILURE: disconnected",
    }))
  })

  it("aborts during backoff without starting another attempt", async () => {
    vi.mocked(streamChat).mockImplementation(async (_config, _messages, attemptCallbacks) => {
      attemptCallbacks.onError(new Error("HTTP 529 overloaded"))
    })
    const controller = new AbortController()
    const promise = streamChatWithRetry(
      config,
      [{ role: "user", content: "test" }],
      callbacks(),
      { signal: controller.signal },
    )
    await Promise.resolve()
    controller.abort()

    await expect(promise).rejects.toMatchObject({ name: "AbortError" })
    expect(streamChat).toHaveBeenCalledOnce()
  })

  it.each([
    ["UPSTREAM_FAILURE: 流式响应读取超时", true],
    ["HTTP 503 service unavailable", true],
    ["HTTP 429", true],
    ["provider overloaded", true],
    ["rate limit exceeded", true],
    ["LOGIN_REQUIRED: login required", false],
    ["WORKFLOW_UNAVAILABLE: 已停用", false],
    ["INSUFFICIENT_BALANCE: recharge", false],
    ["HTTP 401 unauthorized", false],
    ["HTTP 403 forbidden", false],
    ["invalid request", false],
  ])("classifies %s as retryable=%s", (message, retryable) => {
    expect(isRetryableLlmError(new Error(message))).toBe(retryable)
  })

  it("does not retry context budget or abort errors", () => {
    expect(isRetryableLlmError(new LlmContextBudgetExceededError(2, 1))).toBe(false)
    expect(isRetryableLlmError(new DOMException("Aborted", "AbortError"))).toBe(false)
  })
})
