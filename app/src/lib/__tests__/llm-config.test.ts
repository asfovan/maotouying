import { describe, expect, it } from "vitest"
import { validateChatLlmConfig } from "@/lib/llm-config"
import { DEFAULT_LLM_CONFIG, type LlmConfig } from "@/stores/app-store"

function makeConfig(overrides: Partial<LlmConfig> = {}): LlmConfig {
  return {
    ...DEFAULT_LLM_CONFIG,
    apiKeys: {
      ...DEFAULT_LLM_CONFIG.apiKeys,
      openai: "sk-test",
    },
    ...overrides,
  }
}

describe("llm config helpers", () => {
  it("requires the selected provider API key before chat can start", () => {
    expect(validateChatLlmConfig(makeConfig({
      apiKeys: {
        ...DEFAULT_LLM_CONFIG.apiKeys,
        openai: "",
      },
    }))).toBe(
      "请先在 LLM 设置中填写 OpenAI 的 API Key。",
    )
  })

  it("requires a selected model before chat can start", () => {
    expect(validateChatLlmConfig(makeConfig({ selectedModel: "" }))).toBe(
      "请先在 LLM 设置中选择模型。",
    )
  })

  it("uses the selected provider label in the missing-key message", () => {
    expect(validateChatLlmConfig(makeConfig({
      apiKeys: DEFAULT_LLM_CONFIG.apiKeys,
      selectedProvider: "deepseek",
      selectedModel: "deepseek-v4-pro",
    }))).toBe(
      "请先在 LLM 设置中填写 DeepSeek 的 API Key。",
    )
  })

  it("accepts a configured provider LLM config", () => {
    expect(validateChatLlmConfig(makeConfig())).toBeNull()
  })
})
