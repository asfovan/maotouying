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
      selectedProvider: "glm",
      selectedModel: "glm-5.1",
      thinkingLevel: "high",
      thinkingLevelsByModel: {},
    })).toBe("off")
  })

  it("restores each toggle model's own setting without leaking into OpenAI", () => {
    const glmConfig = selectLlmModel(
      DEFAULT_LLM_CONFIG,
      "glm",
      "glm-5.1",
    )
    const enabledGlm = updateSelectedModelThinkingLevel(glmConfig, "high")
    const openAIConfig = selectLlmModel(enabledGlm, "openai", "gpt-5.6-luna")

    expect(openAIConfig.thinkingLevel).toBe("off")
    expect(getModelThinkingLevel(openAIConfig)).toBe("off")

    const restoredGlm = selectLlmModel(openAIConfig, "glm", "glm-5.1")
    expect(restoredGlm.thinkingLevel).toBe("high")
    expect(getModelThinkingLevel(restoredGlm)).toBe("high")
  })

  it("isolates two models from the same provider", () => {
    const first = updateSelectedModelThinkingLevel(
      selectLlmModel(DEFAULT_LLM_CONFIG, "glm", "glm-5.1"),
      "high",
    )
    const second = selectLlmModel(first, "glm", "glm-5.2")

    expect(second.thinkingLevel).toBe("off")
    expect(selectLlmModel(second, "glm", "glm-5.1").thinkingLevel).toBe("high")
  })

  it("normalizes KIMI K3 to its supported reasoning effort levels", () => {
    const kimi = selectLlmModel(DEFAULT_LLM_CONFIG, "kimi", "kimi-k3")

    expect(kimi.effortLevel).toBe("max")
    expect(selectLlmModel({ ...kimi, effortLevel: "low" }, "kimi", "kimi-k3").effortLevel)
      .toBe("low")
  })

  it("normalizes DeepSeek to low/high/max and defaults legacy xhigh to high", () => {
    const deepseek = selectLlmModel(DEFAULT_LLM_CONFIG, "deepseek", "deepseek-v4-pro")

    expect(deepseek.effortLevel).toBe("high")
    expect(deepseek.thinkingLevel).toBe("off")
    expect(selectLlmModel(
      { ...deepseek, effortLevel: "max" },
      "deepseek",
      "deepseek-v4-flash",
    )).toMatchObject({ effortLevel: "max", thinkingLevel: "off" })
  })
})
