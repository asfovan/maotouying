import { describe, expect, it } from "vitest"
import {
  LlmContextBudgetExceededError,
  assertChatRequestFitsContext,
  estimateChatRequestTokens,
  estimateTextTokens,
  getEffectiveInputTokenBudget,
  getMaxOutputTokens,
} from "@/lib/llm-context-budget"
import { DEFAULT_LLM_CONFIG } from "@/stores/app-store"

describe("llm-context-budget", () => {
  it("uses the lower user/model input ceiling with a safety reserve", () => {
    expect(getEffectiveInputTokenBudget({
      ...DEFAULT_LLM_CONFIG,
      selectedProvider: "glm",
      selectedModel: "glm-5.1",
      maxInputContextTokens: 500_000,
    })).toBe(180_000)
  })

  it("applies provider/model output limits consistently", () => {
    expect(getMaxOutputTokens(DEFAULT_LLM_CONFIG)).toBe(32_000)
    expect(getMaxOutputTokens({
      ...DEFAULT_LLM_CONFIG,
      selectedProvider: "deepseek",
      selectedModel: "deepseek-v4-pro",
    })).toBe(8_192)
    expect(getMaxOutputTokens(DEFAULT_LLM_CONFIG, 2_000)).toBe(2_000)
  })

  it("counts CJK text, thinking blocks, tool arguments/results, and schemas", () => {
    const estimate = estimateChatRequestTokens(
      [
        { role: "system", content: "系统规则" },
        { role: "user", content: "案情".repeat(100) },
        {
          role: "assistant",
          content: "分析",
          thinkingBlocks: [{ type: "thinking", thinking: "推理".repeat(50) }],
          tool_calls: [{
            id: "call-1",
            type: "function",
            function: { name: "read_file", arguments: JSON.stringify({ path: "材料/合同.md" }) },
          }],
        },
        { role: "tool", tool_call_id: "call-1", content: "结果".repeat(50) },
      ],
      [{
        type: "function",
        function: {
          name: "read_file",
          description: "读取文件",
          parameters: { type: "object", properties: { path: { type: "string" } } },
        },
      }],
    )

    expect(estimate.messages).toBeGreaterThan(estimateTextTokens("案情".repeat(100)))
    expect(estimate.tools).toBeGreaterThan(0)
    expect(estimate.total).toBe(64 + estimate.messages + estimate.tools)
  })

  it("rejects requests beyond the effective hard budget", () => {
    const config = { ...DEFAULT_LLM_CONFIG, maxInputContextTokens: 32_768 }
    expect(() => assertChatRequestFitsContext(
      config,
      [{ role: "user", content: "案".repeat(40_000) }],
    )).toThrow(LlmContextBudgetExceededError)
  })

  it("uses the latest assistant input usage as an anchor for later messages", () => {
    const anchored = estimateChatRequestTokens([
      { role: "user", content: "旧历史".repeat(10_000) },
      { role: "assistant", content: "已处理", usage: { inputTokens: 2_000, outputTokens: 100 } },
      { role: "user", content: "新增问题" },
    ])
    const fallback = estimateChatRequestTokens([
      { role: "user", content: "旧历史".repeat(10_000) },
      { role: "assistant", content: "已处理" },
      { role: "user", content: "新增问题" },
    ])

    expect(anchored.total).toBeGreaterThan(2_000)
    expect(anchored.total).toBeLessThan(fallback.total)
  })

  it("uses provider-specific CJK ratios", () => {
    expect(estimateTextTokens("中华人民共和国", "openai"))
      .toBeGreaterThan(estimateTextTokens("中华人民共和国", "deepseek"))
  })
})
