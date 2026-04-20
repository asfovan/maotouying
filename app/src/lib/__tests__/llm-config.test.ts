import { describe, expect, it } from "vitest"
import { getEffectiveZhenguoModel, validateChatLlmConfig } from "@/lib/llm-config"
import type { LlmConfig } from "@/stores/app-store"

function makeConfig(overrides: Partial<LlmConfig> = {}): LlmConfig {
  return {
    provider: "zhenguoai",
    apiKey: "",
    model: "MiniMax-M2.7",
    customEndpoint: "",
    maxContextSize: 204800,
    zhenguoClaudeApiKey: "claude-key",
    zhenguoOpenaiApiKey: "openai-key",
    zhenguoChannel: "claude",
    zhenguoModel: "claude-opus-4-7",
    zhenguoReasoningEffort: "high",
    ocrEngine: "disabled",
    ocrApiUrl: "https://api.z.ai/api/paas/v4/layout_parsing",
    ocrApiKey: "",
    ocrModel: "glm-ocr",
    ...overrides,
  }
}

describe("llm config helpers", () => {
  it("normalizes mismatched zhenguo model ids to the active channel default", () => {
    expect(
      getEffectiveZhenguoModel(
        makeConfig({
          zhenguoChannel: "openai",
          zhenguoModel: "claude-opus-4-7",
        }),
      ),
    ).toBe("gpt-5.4")
  })

  it("requires the active zhenguo channel key before chat can start", () => {
    expect(
      validateChatLlmConfig(
        makeConfig({
          zhenguoChannel: "openai",
          zhenguoOpenaiApiKey: "",
        }),
      ),
    ).toBe("请先在 LLM 设置中填写榛果AI 的 OpenAI API Key。")
  })

  it("validates custom provider endpoint and model", () => {
    expect(
      validateChatLlmConfig(
        makeConfig({
          provider: "custom",
          model: "",
        }),
      ),
    ).toBe("请先在 LLM 设置中填写自定义接口地址。")

    expect(
      validateChatLlmConfig(
        makeConfig({
          provider: "custom",
          customEndpoint: "https://example.com/v1",
          model: "",
        }),
      ),
    ).toBe("请先在 LLM 设置中填写自定义模型名称。")
  })
})
