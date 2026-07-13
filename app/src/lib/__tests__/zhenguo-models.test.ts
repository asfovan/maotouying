import { describe, expect, it } from "vitest"
import {
  createEmptyProviderApiKeys,
  getAvailableProviders,
  getProvider,
  normalizeModel,
  type ProviderApiKeys,
} from "@/lib/zhenguo-models"

function makeKeys(overrides: Partial<ProviderApiKeys> = {}): ProviderApiKeys {
  return {
    ...createEmptyProviderApiKeys(),
    ...overrides,
  }
}

function ids(keys: ProviderApiKeys, balance: number | null): string[] {
  return getAvailableProviders(keys, balance).map((provider) => provider.id)
}

describe("zhenguo model provider gating", () => {
  it("hides OpenAI and Anthropic when balance is missing or zero", () => {
    const keys = makeKeys({
      openai: "sk-openai",
      anthropic: "sk-anthropic",
      glm: "sk-glm",
      minimax: "sk-minimax",
      deepseek: "sk-deepseek",
    })

    expect(ids(keys, null)).toEqual(["glm", "minimax", "deepseek"])
    expect(ids(keys, 0)).toEqual(["glm", "minimax", "deepseek"])
  })

  it("allows gated providers only when the account has positive balance", () => {
    const keys = makeKeys({
      openai: "sk-openai",
      anthropic: "sk-anthropic",
      glm: "sk-glm",
    })

    expect(ids(keys, 0.01)).toEqual(["openai", "anthropic", "glm"])
  })

  it("still requires a configured key for every provider", () => {
    const keys = makeKeys({
      openai: "  ",
      anthropic: "sk-anthropic",
      deepseek: "sk-deepseek",
    })

    expect(ids(keys, 10)).toEqual(["anthropic", "deepseek"])
  })

  it("uses the current provider model lists", () => {
    expect(getProvider("openai").models.map((model) => model.id)).toEqual([
      "gpt-5.6-luna",
      "gpt-5.6-terra",
      "gpt-5.6-sol",
    ])
    expect(getProvider("openai").defaultModel).toBe("gpt-5.6-luna")

    expect(getProvider("anthropic").models.map((model) => model.id)).toEqual([
      "claude-opus-4-8",
      "claude-fable-5",
    ])
    expect(getProvider("anthropic").defaultModel).toBe("claude-opus-4-8")

    expect(getProvider("glm").models.map((model) => model.id)).toEqual([
      "glm-5.1",
      "glm-5.2",
    ])
    expect(getProvider("minimax").models.map((model) => model.id)).toEqual([
      "MiniMax-M2.7",
      "MiniMax-M3",
    ])
  })

  it("falls back removed saved models to the new provider defaults", () => {
    expect(normalizeModel("openai", "gpt-5.5")).toBe("gpt-5.6-luna")
    expect(normalizeModel("openai", "gpt-5.4")).toBe("gpt-5.6-luna")
    expect(normalizeModel("anthropic", "claude-sonnet-4-6")).toBe("claude-opus-4-8")
  })
})
