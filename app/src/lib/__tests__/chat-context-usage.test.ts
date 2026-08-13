import { describe, expect, it } from "vitest"
import { deriveChatContextUsage } from "@/lib/chat-context-usage"
import { getEffectiveInputTokenBudget } from "@/lib/llm-context-budget"
import type { DisplayMessage } from "@/stores/chat-store"

const CONFIG = {
  selectedProvider: "openai",
  selectedModel: "gpt-5.6-luna",
  maxInputContextTokens: 204_800,
} as const

function userMessage(content: string, id = "m1"): DisplayMessage {
  return {
    id,
    role: "user",
    content,
    timestamp: 0,
    conversationId: "conv",
  }
}

describe("deriveChatContextUsage", () => {
  it("reports an effectively empty conversation as unused", () => {
    const budget = deriveChatContextUsage([], CONFIG)

    expect(budget.effectiveInputTokens).toBe(getEffectiveInputTokenBudget(CONFIG))
    expect(budget.usageRatio).toBeLessThan(0.01)
  })

  it("keeps usageRatio consistent with the estimated and effective totals", () => {
    const budget = deriveChatContextUsage([userMessage("请审查这份合同。".repeat(200))], CONFIG)

    expect(budget.usageRatio).toBeCloseTo(
      budget.estimatedInputTokens / budget.effectiveInputTokens,
      10,
    )
    expect(budget.estimatedInputTokens).toBeGreaterThan(0)
  })

  it("anchors on the last assistant usage instead of re-estimating the whole history", () => {
    const history: DisplayMessage[] = [
      userMessage("第一轮很长的材料。".repeat(500), "m1"),
      {
        id: "m2",
        role: "assistant",
        content: "已读取。",
        timestamp: 1,
        conversationId: "conv",
        usage: { inputTokens: 40_000, outputTokens: 500 },
      },
    ]

    const anchored = deriveChatContextUsage(history, CONFIG)
    const withoutUsage = deriveChatContextUsage(
      history.map((message) => ({ ...message, usage: undefined })),
      CONFIG,
    )

    expect(anchored.estimatedInputTokens).toBeGreaterThan(40_000)
    expect(anchored.estimatedInputTokens).not.toBe(withoutUsage.estimatedInputTokens)
  })

  it("grows as the conversation grows", () => {
    const short = deriveChatContextUsage([userMessage("短问题")], CONFIG)
    const long = deriveChatContextUsage(
      [userMessage("短问题"), userMessage("追加大量材料。".repeat(1000), "m2")],
      CONFIG,
    )

    expect(long.estimatedInputTokens).toBeGreaterThan(short.estimatedInputTokens)
  })
})
