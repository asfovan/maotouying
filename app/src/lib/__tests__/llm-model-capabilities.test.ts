import { describe, expect, it } from "vitest"
import { getLlmModelCapabilities } from "@/lib/llm-model-capabilities"
import { DEFAULT_LLM_CONFIG } from "@/stores/app-store"
import { updateSelectedModelThinkingLevel } from "@/lib/llm-thinking-config"

describe("LLM model capabilities", () => {
  it.each([
    ["openai", "gpt-5.6-luna", "effort", "native"],
    ["anthropic", "claude-opus-4-8", "effort", "unsupported"],
    ["glm", "glm-5.1", "toggle", "application"],
    ["kimi", "kimi-k3", "effort", "unsupported"],
    ["minimax", "MiniMax-M2.7", "toggle", "unsupported"],
    ["deepseek", "deepseek-v4-pro", "effort", "unsupported"],
  ] as const)(
    "registers %s/%s reasoning and search modes",
    (selectedProvider, selectedModel, reasoningControl, webSearchMode) => {
      expect(getLlmModelCapabilities({
        ...DEFAULT_LLM_CONFIG,
        selectedProvider,
        selectedModel,
      })).toMatchObject({
        reasoningControl,
        webSearchMode,
      })
    },
  )

  it("keeps effort models active while toggle models follow thinkingLevel", () => {
    for (const [selectedProvider, selectedModel] of [
      ["openai", "gpt-5.6-luna"],
      ["anthropic", "claude-opus-4-8"],
      ["kimi", "kimi-k3"],
      ["deepseek", "deepseek-v4-pro"],
    ] as const) {
      const config = {
        ...DEFAULT_LLM_CONFIG,
        selectedProvider,
        selectedModel,
        thinkingLevel: "off",
      } as const
      expect(getLlmModelCapabilities(config).thinkingEnabled).toBe(true)
      expect(getLlmModelCapabilities({ ...config, thinkingLevel: "high" }).thinkingEnabled).toBe(true)
    }

    const glmConfig = {
      ...DEFAULT_LLM_CONFIG,
      selectedProvider: "glm",
      selectedModel: "glm-5.1",
      thinkingLevel: "off",
    } as const
    expect(getLlmModelCapabilities(glmConfig).thinkingEnabled).toBe(false)
    expect(getLlmModelCapabilities(
      updateSelectedModelThinkingLevel(glmConfig, "high"),
    ).thinkingEnabled).toBe(true)
  })

  it("retains the global search preference without enabling unsupported models", () => {
    for (const [selectedProvider, selectedModel] of [
      ["anthropic", "claude-opus-4-8"],
      ["kimi", "kimi-k3"],
      ["minimax", "MiniMax-M2.7"],
      ["deepseek", "deepseek-v4-pro"],
    ] as const) {
      const config = {
        ...DEFAULT_LLM_CONFIG,
        selectedProvider,
        selectedModel,
        webSearchEnabled: true,
      }
      expect(config.webSearchEnabled).toBe(true)
      expect(getLlmModelCapabilities(config).webSearchEnabled).toBe(false)
    }
  })
})
