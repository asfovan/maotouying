import { describe, expect, it } from "vitest"
import { validateChatLlmConfig } from "@/lib/llm-config"
import { DEFAULT_LLM_CONFIG, type LlmConfig } from "@/stores/app-store"
import type { AccountBalanceState } from "@/lib/account-balance"

const AUTHENTICATED_CONTEXT = {
  authenticated: true,
  managedKeySyncStatus: "available" as const,
}

function validate(config: LlmConfig, balance?: AccountBalanceState) {
  return validateChatLlmConfig(config, balance, AUTHENTICATED_CONTEXT)
}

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

describe("llm config helpers", () => {
  it("requires the selected provider API key before chat can start", () => {
    expect(validate(makeConfig({
      apiKeys: {
        ...DEFAULT_LLM_CONFIG.apiKeys,
        openai: "",
      },
    }))).toBe(
      "当前账号没有可用的榛果API Key，请前往账户页处理，或切换到已配置的第三方模型。",
    )
  })

  it("requires a selected model before chat can start", () => {
    expect(validate(makeConfig({ selectedModel: "" }))).toBe(
      "请先在 LLM 设置中选择模型。",
    )
  })

  it("uses the selected provider label in the missing-key message", () => {
    expect(validate(makeConfig({
      apiKeys: DEFAULT_LLM_CONFIG.apiKeys,
      selectedProvider: "deepseek",
      selectedModel: "deepseek-v4-pro",
    }))).toBe(
      "请先在 LLM 设置中填写 DeepSeek 的 API Key。",
    )
  })

  it("accepts a configured provider LLM config", () => {
    expect(validate(makeConfig())).toBeNull()
  })

  it("allows requests while a gateway balance is unknown or stale", () => {
    expect(validate(makeConfig(), balanceState(null, "unknown"))).toBeNull()
    expect(validate(makeConfig(), balanceState(10, "stale"))).toBeNull()
  })

  it("blocks a fresh zero gateway balance without changing the selected model", () => {
    const config = makeConfig({ selectedModel: "gpt-5.6-sol" })
    expect(validate(config, balanceState(0, "fresh"))).toBe(
      "榛果API 可用余额不足，请先充值",
    )
    expect(config.selectedProvider).toBe("openai")
    expect(config.selectedModel).toBe("gpt-5.6-sol")
  })

  it("does not gate direct-provider models on the account balance", () => {
    const config = makeConfig({
      apiKeys: { ...DEFAULT_LLM_CONFIG.apiKeys, deepseek: "sk-deepseek" },
      selectedProvider: "deepseek",
      selectedModel: "deepseek-v4-pro",
    })
    expect(validate(config, balanceState(0, "fresh"))).toBeNull()
  })
})
