import { afterEach, describe, expect, it } from "vitest"
import {
  applyRemoteModelCatalog,
  createEmptyProviderApiKeys,
  getConfiguredProviders,
  getProvider,
  getProviderAccessState,
  getProviders,
  normalizeModel,
  normalizeProviderApiKeys,
  resetModelCatalogToBuiltin,
  type ProviderApiKeys,
} from "@/lib/zhenguo-models"
import type { AccountBalanceState } from "@/lib/account-balance"

function makeKeys(overrides: Partial<ProviderApiKeys> = {}): ProviderApiKeys {
  return {
    ...createEmptyProviderApiKeys(),
    ...overrides,
  }
}

function ids(keys: ProviderApiKeys): string[] {
  return getConfiguredProviders(keys).map((provider) => provider.id)
}

function balanceState(
  balance: number | null,
  freshness: AccountBalanceState["freshness"],
): AccountBalanceState {
  return {
    balance,
    freshness,
    refreshing: false,
    error: null,
    verifiedAt: freshness === "fresh" ? Date.now() : null,
  }
}

describe("zhenguo model provider gating", () => {
  afterEach(() => {
    resetModelCatalogToBuiltin()
  })

  it("keeps configured OpenAI and Anthropic visible for unknown and zero balances", () => {
    const keys = makeKeys({
      openai: "sk-openai",
      anthropic: "sk-anthropic",
      glm: "sk-glm",
      kimi: "sk-kimi",
      minimax: "sk-minimax",
      deepseek: "sk-deepseek",
    })

    expect(ids(keys)).toEqual(["openai", "anthropic", "glm", "kimi", "minimax", "deepseek"])
  })

  it("reports balance access independently from provider configuration", () => {
    const keys = makeKeys({
      openai: "sk-openai",
      anthropic: "sk-anthropic",
      glm: "sk-glm",
    })

    expect(getProviderAccessState("openai", keys, balanceState(null, "unknown"))).toBe(
      "balance-pending",
    )
    expect(getProviderAccessState("openai", keys, balanceState(5, "stale"))).toBe(
      "balance-pending",
    )
    expect(getProviderAccessState("openai", keys, balanceState(0, "fresh"))).toBe(
      "insufficient-balance",
    )
    expect(getProviderAccessState("openai", keys, balanceState(0.01, "fresh"))).toBe(
      "available",
    )
    expect(getProviderAccessState("glm", keys, balanceState(0, "fresh"))).toBe("available")
  })

  it("still requires a configured key for every provider", () => {
    const keys = makeKeys({
      openai: "  ",
      anthropic: "sk-anthropic",
      deepseek: "sk-deepseek",
    })

    expect(ids(keys)).toEqual(["anthropic", "deepseek"])
    expect(getProviderAccessState("openai", keys, balanceState(10, "fresh"), {
      authenticated: true,
      managedKeySyncStatus: "missing",
    })).toBe("managed-key-missing")
  })

  it("distinguishes login, managed-key sync, and user-provided key states", () => {
    const keys = makeKeys()
    const balance = balanceState(10, "fresh")

    expect(getProviderAccessState("openai", keys, balance, {
      authenticated: false,
      managedKeySyncStatus: "idle",
    })).toBe("login-required")
    expect(getProviderAccessState("openai", keys, balance, {
      authenticated: true,
      managedKeySyncStatus: "syncing",
    })).toBe("managed-key-syncing")
    expect(getProviderAccessState("openai", keys, balance, {
      authenticated: true,
      managedKeySyncStatus: "error",
    })).toBe("managed-key-error")
    expect(getProviderAccessState("deepseek", keys, balance, {
      authenticated: true,
      managedKeySyncStatus: "available",
    })).toBe("user-key-missing")

    const cachedKeys = makeKeys({ openai: "cached-key" })
    expect(getProviderAccessState("openai", cachedKeys, balance, {
      authenticated: true,
      managedKeySyncStatus: "missing",
    })).toBe("managed-key-missing")
    expect(getProviderAccessState("openai", cachedKeys, balance, {
      authenticated: true,
      managedKeySyncStatus: "syncing",
    })).toBe("available-cached-syncing")
    expect(getProviderAccessState("openai", cachedKeys, balance, {
      authenticated: true,
      managedKeySyncStatus: "error",
    })).toBe("available-cached-sync-error")
  })

  it("uses the current provider model lists", () => {
    expect(getProvider("openai").models.map((model) => model.id)).toEqual([
      "gpt-5.6-terra",
      "gpt-5.6-sol",
    ])
    expect(getProvider("openai").defaultModel).toBe("gpt-5.6-terra")
    // 上游实际上下文是 400K，不是 1M；高估会让长上下文请求被上游直接打回。
    expect(getProvider("openai").models.map((model) => model.maxInputTokens)).toEqual([
      400_000,
      400_000,
    ])

    expect(getProvider("anthropic").models.map((model) => model.id)).toEqual([
      "claude-fable-5",
      "claude-opus-5",
      "claude-sonnet-5",
    ])
    expect(getProvider("anthropic").defaultModel).toBe("claude-opus-5")

    expect(getProvider("glm").models.map((model) => model.id)).toEqual([
      "glm-5.1",
      "glm-5.2",
    ])
    expect(getProvider("kimi").models.map((model) => model.id)).toEqual(["kimi-k3"])
    expect(getProvider("kimi").defaultModel).toBe("kimi-k3")
    expect(getProvider("minimax").models.map((model) => model.id)).toEqual([
      "MiniMax-M2.7",
      "MiniMax-M3",
    ])
    expect(getProvider("deepseek").models.map((model) => model.effortLevels)).toEqual([
      ["low", "high", "max"],
      ["low", "high", "max"],
    ])
  })

  it("falls back removed saved models to the new provider defaults", () => {
    expect(normalizeModel("openai", "gpt-5.5")).toBe("gpt-5.6-terra")
    expect(normalizeModel("openai", "gpt-5.6-luna")).toBe("gpt-5.6-terra")
    expect(normalizeModel("anthropic", "claude-sonnet-4-6")).toBe("claude-opus-5")
    expect(normalizeModel("anthropic", "claude-opus-4-8")).toBe("claude-opus-5")
  })

  it("applies remote account-managed models without changing transport capabilities", () => {
    applyRemoteModelCatalog({
      version: 1,
      providers: [{
        id: "openai",
        label: "榛果 OpenAI",
        default_model: "gpt-next",
        models: [{
          id: "gpt-next",
          label: "GPT Next",
          max_input_tokens: 200_000,
          max_output_tokens: 16_000,
        }],
      }],
    })

    expect(getProviders().map((provider) => provider.id)).toEqual([
      "openai",
      "glm",
      "kimi",
      "minimax",
      "deepseek",
    ])
    expect(getProvider("openai")).toMatchObject({
      label: "榛果 OpenAI",
      transport: "openai-responses",
      baseUrl: "https://api.zhenguo.ai",
      defaultModel: "gpt-next",
    })
    expect(getProvider("openai").models[0]).toMatchObject({
      id: "gpt-next",
      reasoningControl: "effort",
      webSearch: "native",
      maxInputTokens: 200_000,
      maxOutputTokens: 16_000,
    })
  })

  it("keeps hidden provider key slots and protocol-safe provider fallbacks", () => {
    applyRemoteModelCatalog({
      version: 1,
      providers: [{
        id: "anthropic",
        label: "Anthropic",
        default_model: "claude-next",
        models: [{
          id: "claude-next",
          label: "Claude Next",
          max_input_tokens: 0,
          max_output_tokens: 0,
        }],
      }],
    })

    expect(normalizeProviderApiKeys({ anthropic: "managed" })).toEqual({
      openai: "",
      anthropic: "managed",
      glm: "",
      kimi: "",
      minimax: "",
      deepseek: "",
    })
    expect(getProvider("openai").transport).toBe("openai-responses")
    expect(getProvider("openai").id).toBe("openai")
  })
})
