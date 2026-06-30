import { describe, expect, it } from "vitest"
import {
  createEmptyProviderApiKeys,
  getAvailableProviders,
  getProvider,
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

  it("uses the current GLM and MiniMax model lists", () => {
    expect(getProvider("glm").models.map((model) => model.id)).toEqual([
      "glm-5.1",
      "glm-5.2",
    ])
    expect(getProvider("minimax").models.map((model) => model.id)).toEqual([
      "MiniMax-M2.7",
      "MiniMax-M3",
    ])
  })
})
