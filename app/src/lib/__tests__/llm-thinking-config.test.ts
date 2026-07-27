import { describe, expect, it } from "vitest"
import {
  getModelThinkingLevel,
  selectLlmModel,
  updateSelectedModelThinkingLevel,
} from "@/lib/llm-thinking-config"
import { DEFAULT_LLM_CONFIG } from "@/stores/app-store"

describe("LLM thinking config", () => {
  it("does not reuse a legacy global level when the per-model map exists", () => {
    expect(getModelThinkingLevel({
      ...DEFAULT_LLM_CONFIG,
      selectedProvider: "deepseek",
      selectedModel: "deepseek-v4-pro",
      thinkingLevel: "high",
      thinkingLevelsByModel: {},
    })).toBe("off")
  })

  it("restores each toggle model's own setting without leaking into OpenAI", () => {
    const deepSeekConfig = selectLlmModel(
      DEFAULT_LLM_CONFIG,
      "deepseek",
      "deepseek-v4-pro",
    )
    const enabledDeepSeek = updateSelectedModelThinkingLevel(deepSeekConfig, "high")
    const openAIConfig = selectLlmModel(enabledDeepSeek, "openai", "gpt-5.6-luna")

    expect(openAIConfig.thinkingLevel).toBe("off")
    expect(getModelThinkingLevel(openAIConfig)).toBe("off")

    const restoredDeepSeek = selectLlmModel(openAIConfig, "deepseek", "deepseek-v4-pro")
    expect(restoredDeepSeek.thinkingLevel).toBe("high")
    expect(getModelThinkingLevel(restoredDeepSeek)).toBe("high")
  })

  it("isolates two models from the same provider", () => {
    const pro = updateSelectedModelThinkingLevel(
      selectLlmModel(DEFAULT_LLM_CONFIG, "deepseek", "deepseek-v4-pro"),
      "high",
    )
    const flash = selectLlmModel(pro, "deepseek", "deepseek-v4-flash")

    expect(flash.thinkingLevel).toBe("off")
    expect(selectLlmModel(flash, "deepseek", "deepseek-v4-pro").thinkingLevel).toBe("high")
  })
})
