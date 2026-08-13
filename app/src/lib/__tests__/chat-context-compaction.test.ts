import { beforeEach, describe, expect, it, vi } from "vitest"
import type { StreamCallbacks } from "@/lib/llm-client"
import { prepareChatContext } from "@/lib/chat-context-compaction"
import { DEFAULT_LLM_CONFIG } from "@/stores/app-store"
import type { DisplayMessage } from "@/stores/chat-store"
import { createAppError } from "@/lib/app-error"

const mocks = vi.hoisted(() => ({ streamChat: vi.fn() }))

vi.mock("@/lib/llm-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/llm-client")>("@/lib/llm-client")
  return { ...actual, streamChat: mocks.streamChat }
})

function message(
  id: string,
  role: "user" | "assistant" | "system",
  content: string,
  timestamp: number,
): DisplayMessage {
  return { id, role, content, timestamp, conversationId: "conv-1" }
}

function longConversation(): DisplayMessage[] {
  return Array.from({ length: 6 }, (_, index) => {
    const turn = index + 1
    return [
      message(`u-${turn}`, "user", `问题${turn}：${"案".repeat(2_600)}`, turn * 2),
      message(`a-${turn}`, "assistant", `回答${turn}：${"情".repeat(2_600)}`, turn * 2 + 1),
    ]
  }).flat()
}

describe("chat-context-compaction", () => {
  beforeEach(() => vi.clearAllMocks())

  it("keeps short conversations verbatim without invoking the compactor", async () => {
    const result = await prepareChatContext({
      config: DEFAULT_LLM_CONFIG,
      systemMessages: [{ role: "system", content: "系统提示" }],
      displayMessages: [
        message("u-1", "user", "问题", 1),
        message("a-1", "assistant", "回答", 2),
      ],
      tools: [],
    })

    expect(mocks.streamChat).not.toHaveBeenCalled()
    expect(result.checkpoint).toBeUndefined()
    expect(result.messages.map((item) => item.content)).toEqual(["系统提示", "问题", "回答"])
  })

  it("summarizes old complete turns and preserves four recent turns verbatim", async () => {
    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        callbacks.onToken("- 用户正在分析合同\n- 早期两轮已完成")
        callbacks.onFinishReason?.("stop")
        callbacks.onDone()
      },
    )

    const result = await prepareChatContext({
      config: { ...DEFAULT_LLM_CONFIG, maxInputContextTokens: 32_768 },
      systemMessages: [{ role: "system", content: "系统提示" }],
      displayMessages: longConversation(),
      tools: [],
    })

    expect(mocks.streamChat).toHaveBeenCalledOnce()
    expect(result.checkpoint).toMatchObject({
      summarizedThroughMessageId: "a-2",
      strategy: "model",
    })
    const combined = result.messages.map((item) => item.content).join("\n")
    expect(combined).toContain("<conversation_summary>")
    expect(combined).not.toContain("问题1：")
    expect(combined).toContain("问题4：")
    expect(combined).toContain("回答6：")
    expect(result.generationMeta).toMatchObject({
      contextCompacted: true,
      compactionFallback: false,
    })
    expect(result.generationMeta.estimatedInputTokensAfter)
      .toBeLessThanOrEqual(Math.floor(32_768 * 0.9 * 0.6))
  })

  it("keeps display system messages attached to their adjacent turn during compaction", async () => {
    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        callbacks.onToken("早期对话摘要")
        callbacks.onFinishReason?.("stop")
        callbacks.onDone()
      },
    )
    const displayMessages = longConversation()
    displayMessages.splice(9, 0, message(
      "system-notice",
      "system",
      "OCR 已完成，可继续读取。",
      10,
    ))

    const result = await prepareChatContext({
      config: { ...DEFAULT_LLM_CONFIG, maxInputContextTokens: 32_768 },
      systemMessages: [{ role: "system", content: "系统提示" }],
      displayMessages,
      tools: [],
    })

    const notice = result.messages.find((item) => item.content.includes("OCR 已完成"))
    expect(notice).toEqual({
      role: "user",
      content: "<display_system_message>\nOCR 已完成，可继续读取。\n</display_system_message>",
    })
  })

  it("falls back to deterministic whole-turn trimming when summary generation fails", async () => {
    mocks.streamChat.mockImplementation(
      async (_config: unknown, _messages: unknown, callbacks: StreamCallbacks) => {
        callbacks.onError(new Error("upstream unavailable"))
        callbacks.onDone()
      },
    )

    const result = await prepareChatContext({
      config: { ...DEFAULT_LLM_CONFIG, maxInputContextTokens: 32_768 },
      systemMessages: [{ role: "system", content: "系统提示" }],
      displayMessages: longConversation(),
      tools: [],
    })

    expect(result.checkpoint).toBeUndefined()
    expect(result.generationMeta.compactionFallback).toBe(true)
    expect(result.messages.some((item) => item.content.includes("自动上下文摘要本次生成失败"))).toBe(true)
    expect(result.messages.map((item) => item.content).join("\n")).not.toContain("问题1：")
  })

  it("does not silently fall back when membership access is rejected", async () => {
    mocks.streamChat.mockRejectedValue(
      createAppError("MEMBERSHIP_REQUIRED", "当前账号尚未开通猫头鹰会员。"),
    )

    await expect(prepareChatContext({
      config: { ...DEFAULT_LLM_CONFIG, maxInputContextTokens: 32_768 },
      systemMessages: [{ role: "system", content: "系统提示" }],
      displayMessages: longConversation(),
      tools: [],
    })).rejects.toMatchObject({ code: "MEMBERSHIP_REQUIRED" })
  })

  it("ignores a checkpoint whose boundary message is no longer present", async () => {
    const result = await prepareChatContext({
      config: DEFAULT_LLM_CONFIG,
      systemMessages: [{ role: "system", content: "系统提示" }],
      displayMessages: [
        message("u-2", "user", "当前问题", 3),
        message("a-2", "assistant", "当前回答", 4),
      ],
      tools: [],
      checkpoint: {
        schemaVersion: 1,
        summary: "已失效的旧摘要",
        summarizedThroughMessageId: "missing-message",
        summarizedThroughTimestamp: 2,
        sourceMessageCount: 2,
        createdAt: 10,
        updatedAt: 11,
        providerId: "openai",
        modelId: "gpt-5.6-luna",
        strategy: "model",
      },
    })

    expect(result.messages.map((item) => item.content)).toEqual([
      "系统提示",
      "当前问题",
      "当前回答",
    ])
    expect(result.generationMeta.contextCompacted).toBe(false)
  })
})
