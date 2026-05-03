import { describe, expect, it } from "vitest"
import { validateChatLlmConfig } from "@/lib/llm-config"
import { DEFAULT_LLM_CONFIG, type LlmConfig } from "@/stores/app-store"

function makeConfig(overrides: Partial<LlmConfig> = {}): LlmConfig {
  return {
    ...DEFAULT_LLM_CONFIG,
    apiKey: "sk-test",
    ...overrides,
  }
}

describe("llm config helpers", () => {
  it("requires the unified API key before chat can start", () => {
    expect(validateChatLlmConfig(makeConfig({ apiKey: "" }))).toBe(
      "请先在 LLM 设置中填写 API Key。",
    )
  })

  it("requires a selected model before chat can start", () => {
    expect(validateChatLlmConfig(makeConfig({ selectedModel: "" }))).toBe(
      "请先在 LLM 设置中选择模型。",
    )
  })

  it("rejects non-unified LLM endpoints", () => {
    expect(validateChatLlmConfig(makeConfig({ endpoint: "https://api.example.com" }))).toBe(
      "所有 LLM 请求需经 api.zhenguo.ai 中转。",
    )
  })

  it("accepts a configured unified LLM config", () => {
    expect(validateChatLlmConfig(makeConfig())).toBeNull()
  })
})
