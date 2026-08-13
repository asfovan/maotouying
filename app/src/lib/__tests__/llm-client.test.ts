import { beforeEach, describe, expect, it, vi } from "vitest"

import { startLlmStream } from "@/commands/llm"
import {
  decodeLlmStreamBase64,
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  streamChat,
} from "@/lib/llm-client"
import type { WorkflowEntitlementVerification } from "@/lib/workflow-entitlement"
import { DEFAULT_LLM_CONFIG, type LlmConfig } from "@/stores/app-store"
import { useAuthStore } from "@/stores/auth-store"
import { useWorkflowEntitlementStore } from "@/stores/workflow-entitlement-store"

type EventHandler = (event: { payload: Record<string, unknown> }) => void

const mocks = vi.hoisted(() => ({
  listeners: new Map<string, EventHandler>(),
  lines: [] as string[],
}))

function encodeBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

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
      payload: { requestId, bytes: encodeBase64(body) },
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

function makeChatConfig(
  selectedProvider: "kimi" | "deepseek",
  selectedModel: string,
): LlmConfig {
  return {
    ...DEFAULT_LLM_CONFIG,
    apiKeys: {
      ...DEFAULT_LLM_CONFIG.apiKeys,
      [selectedProvider]: `${selectedProvider}-key`,
    },
    selectedProvider,
    selectedModel,
    effortLevel: "high",
  }
}

function setLlmAccess(isVip = true) {
  const now = Date.now()
  const lease: WorkflowEntitlementVerification = {
    status: "valid",
    kid: "test-key",
    userId: 1,
    product: "lawyer",
    isVip,
    vipExpiresAt: null,
    enabledWorkflows: [],
    allowedWorkflows: [],
    freeWorkflows: [],
    issuedAtMs: now - 1_000,
    notBeforeMs: now - 1_000,
    expiresAtMs: now + 60_000,
  }
  useAuthStore.setState({
    status: "authenticated",
    user: { id: 1, email: "member@example.com", username: "member" },
  })
  useWorkflowEntitlementStore.setState({
    status: "valid",
    lease,
    error: null,
    refreshError: null,
  })
}

describe("llm-client streaming terminal handling", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listeners.clear()
    mocks.lines = []
    setLlmAccess()
  })

  it("decodes base64 IPC network chunks without changing UTF-8 bytes", () => {
    const text = "中华人民共和国合同"
    expect(new TextDecoder().decode(decodeLlmStreamBase64(encodeBase64(text)))).toBe(text)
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

  it("keeps delivered content when a terminal stream error arrives afterward", async () => {
    mocks.lines = [
      "data: {\"choices\":[{\"delta\":{\"content\":\"已完成正文\"}}]}",
      "data: {\"error\":{\"message\":\"尾部连接错误\",\"type\":\"server_error\"}}",
    ]
    const onDone = vi.fn()
    const onError = vi.fn()
    const onNonFatalError = vi.fn()
    const onFinishReason = vi.fn()

    await streamChat(
      makeChatConfig("kimi", "kimi-k3"),
      [{ role: "user", content: "测试" }],
      {
        onToken: vi.fn(),
        onDone,
        onError,
        onNonFatalError,
        onFinishReason,
      },
    )

    expect(onError).not.toHaveBeenCalled()
    expect(onNonFatalError).toHaveBeenCalledWith(expect.objectContaining({
      message: "尾部连接错误 (server_error)",
    }))
    expect(onFinishReason).toHaveBeenCalledWith("stop")
    expect(onDone).toHaveBeenCalledOnce()
  })

  it("normalizes a gateway membership rejection into a structured access error", async () => {
    mocks.lines = [
      "data: {\"type\":\"response.failed\",\"error\":{\"message\":\"MEMBERSHIP_REQUIRED: 当前账号尚未开通猫头鹰会员。\"}}",
    ]
    const onDone = vi.fn()
    const onError = vi.fn()

    await streamChat(
      makeOpenAiConfig(),
      [{ role: "user", content: "测试" }],
      { onToken: vi.fn(), onDone, onError },
    )

    expect(onDone).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({
      code: "MEMBERSHIP_REQUIRED",
      title: "需要猫头鹰会员",
      detail: "当前账号尚未开通猫头鹰会员。",
      hint: "开通猫头鹰会员后即可使用 AI 能力。",
    }))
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

  it("accepts content and finish_reason delivered in the same chat chunk", async () => {
    mocks.lines = [
      "data: {\"choices\":[{\"delta\":{\"content\":\"完整回答\"},\"finish_reason\":\"stop\"}]}",
    ]
    const onToken = vi.fn()
    const onDone = vi.fn()
    const onError = vi.fn()

    await streamChat(
      makeChatConfig("kimi", "kimi-k3"),
      [{ role: "user", content: "测试" }],
      { onToken, onDone, onError },
    )

    expect(onToken).toHaveBeenCalledWith("完整回答")
    expect(onDone).toHaveBeenCalledOnce()
    expect(onError).not.toHaveBeenCalled()
  })

  it("forwards parsed usage callbacks", async () => {
    mocks.lines = [
      "data: {\"choices\":[{\"delta\":{\"content\":\"完整回答\"},\"finish_reason\":\"stop\"}]}",
      "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":120,\"completion_tokens\":30}}",
    ]
    const onUsage = vi.fn()
    await streamChat(
      makeChatConfig("kimi", "kimi-k3"),
      [{ role: "user", content: "测试" }],
      { onToken: vi.fn(), onUsage, onDone: vi.fn(), onError: vi.fn() },
    )

    expect(onUsage).toHaveBeenCalledWith({ inputTokens: 120, outputTokens: 30 })
  })

  it("rebuilds URL, credentials, and model body after switching providers", async () => {
    mocks.lines = [
      "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"}}]}",
      "data: {\"choices\":[{\"finish_reason\":\"stop\",\"delta\":{}}]}",
    ]

    const callbacks = {
      onToken: vi.fn(),
      onDone: vi.fn(),
      onError: vi.fn(),
    }
    await streamChat(
      makeChatConfig("kimi", "kimi-k3"),
      [{ role: "user", content: "你是什么模型？" }],
      callbacks,
    )
    await streamChat(
      makeChatConfig("deepseek", "deepseek-v4-flash"),
      [{ role: "user", content: "你是什么模型？" }],
      callbacks,
    )

    const [kimiRequest, deepseekRequest] = vi.mocked(startLlmStream).mock.calls.map(
      ([request]) => request,
    )
    expect(kimiRequest).toMatchObject({
      url: "https://api.moonshot.cn/v1/chat/completions",
      headers: { Authorization: "Bearer kimi-key" },
      body: { model: "kimi-k3" },
    })
    expect(deepseekRequest).toMatchObject({
      url: "https://api.deepseek.com/v1/chat/completions",
      headers: { Authorization: "Bearer deepseek-key" },
      body: {
        model: "deepseek-v4-flash",
        thinking: { type: "enabled" },
        reasoning_effort: "high",
      },
    })
  })

  it("uses the default chat idle timeout when no override is provided", async () => {
    mocks.lines = [
      "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"},\"finish_reason\":\"stop\"}]}",
    ]
    await streamChat(
      makeChatConfig("kimi", "kimi-k3"),
      [{ role: "user", content: "测试" }],
      { onToken: vi.fn(), onDone: vi.fn(), onError: vi.fn() },
    )

    expect(vi.mocked(startLlmStream).mock.calls[0]?.[0]).toMatchObject({
      idleTimeoutMs: DEFAULT_STREAM_IDLE_TIMEOUT_MS,
    })
  })

  it("rejects non-members before starting the native LLM stream", async () => {
    setLlmAccess(false)
    const onDone = vi.fn()
    const onError = vi.fn()

    await expect(streamChat(
      makeOpenAiConfig(),
      [{ role: "user", content: "测试" }],
      { onToken: vi.fn(), onDone, onError },
    )).rejects.toMatchObject({
      code: "MEMBERSHIP_REQUIRED",
      title: "需要猫头鹰会员",
    })
    expect(startLlmStream).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
    expect(onDone).not.toHaveBeenCalled()
  })
})
