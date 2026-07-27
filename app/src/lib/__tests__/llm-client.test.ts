import { beforeEach, describe, expect, it, vi } from "vitest"

import { streamChat } from "@/lib/llm-client"
import { DEFAULT_LLM_CONFIG, type LlmConfig } from "@/stores/app-store"

type EventHandler = (event: { payload: Record<string, unknown> }) => void

const mocks = vi.hoisted(() => ({
  listeners: new Map<string, EventHandler>(),
  lines: [] as string[],
}))

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, handler: EventHandler) => {
    mocks.listeners.set(name, handler)
    return () => {
      mocks.listeners.delete(name)
    }
  }),
}))

vi.mock("@/commands/llm", () => ({
  cancelLlmStream: vi.fn(async () => {}),
  startLlmStream: vi.fn(async (request: { requestId: string }) => {
    const requestId = request.requestId
    mocks.listeners.get("llm-stream-meta")?.({
      payload: { requestId, contentType: "text/event-stream" },
    })
    const body = `${mocks.lines.join("\n")}\n`
    mocks.listeners.get("llm-stream-chunk")?.({
      payload: { requestId, bytes: [...new TextEncoder().encode(body)] },
    })
    mocks.listeners.get("llm-stream-done")?.({ payload: { requestId } })
  }),
}))

function makeOpenAiConfig(): LlmConfig {
  return {
    ...DEFAULT_LLM_CONFIG,
    apiKeys: {
      ...DEFAULT_LLM_CONFIG.apiKeys,
      openai: "sk-test",
    },
    selectedProvider: "openai",
    selectedModel: "gpt-5.6-luna",
  }
}

describe("llm-client streaming terminal handling", () => {
  beforeEach(() => {
    mocks.listeners.clear()
    mocks.lines = []
  })

  it("reports response.failed after reasoning instead of completing silently", async () => {
    mocks.lines = [
      "data: {\"type\":\"response.output_item.added\",\"output_index\":0,\"item\":{\"type\":\"reasoning\"}}",
      "data: {\"type\":\"response.reasoning_summary_text.delta\",\"output_index\":0,\"delta\":\"正在分析\"}",
      "data: {\"type\":\"response.failed\",\"error\":{\"message\":\"upstream processing failed\"}}",
    ]
    const onDone = vi.fn()
    const onError = vi.fn()

    await streamChat(
      makeOpenAiConfig(),
      [{ role: "user", content: "测试" }],
      {
        onToken: vi.fn(),
        onThinkingBlocks: vi.fn(),
        onDone,
        onError,
      },
    )

    expect(onDone).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledOnce()
    expect(onError.mock.calls[0]?.[0]).toMatchObject({ message: "upstream processing failed" })
  })

  it("rejects a completed reasoning-only response with no usable output", async () => {
    mocks.lines = [
      "data: {\"type\":\"response.output_item.added\",\"output_index\":0,\"item\":{\"type\":\"reasoning\"}}",
      "data: {\"type\":\"response.reasoning_summary_text.delta\",\"output_index\":0,\"delta\":\"只有思考\"}",
      "data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\"}}",
    ]
    const onDone = vi.fn()
    const onError = vi.fn()

    await streamChat(
      makeOpenAiConfig(),
      [{ role: "user", content: "测试" }],
      { onToken: vi.fn(), onDone, onError },
    )

    expect(onDone).not.toHaveBeenCalled()
    expect(onError.mock.calls[0]?.[0]).toMatchObject({
      message: "LLM 未返回可用内容，请重试",
    })
  })

  it("rejects EOF without a terminal event instead of accepting a partial answer", async () => {
    mocks.lines = [
      "data: {\"type\":\"response.output_text.delta\",\"output_index\":0,\"delta\":\"未完成的回答\"}",
    ]
    const onDone = vi.fn()
    const onError = vi.fn()

    await streamChat(
      makeOpenAiConfig(),
      [{ role: "user", content: "测试" }],
      { onToken: vi.fn(), onDone, onError },
    )

    expect(onDone).not.toHaveBeenCalled()
    expect(onError.mock.calls[0]?.[0]).toMatchObject({
      message: "LLM 连接在响应完成前结束，请重试",
    })
  })

  it("keeps normal completed responses working", async () => {
    mocks.lines = [
      "data: {\"type\":\"response.output_text.delta\",\"output_index\":0,\"delta\":\"正常回答\"}",
      "data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\"}}",
    ]
    const onToken = vi.fn()
    const onDone = vi.fn()
    const onError = vi.fn()

    await streamChat(
      makeOpenAiConfig(),
      [{ role: "user", content: "测试" }],
      { onToken, onDone, onError },
    )

    expect(onToken).toHaveBeenCalledWith("正常回答")
    expect(onDone).toHaveBeenCalledOnce()
    expect(onError).not.toHaveBeenCalled()
  })
})
