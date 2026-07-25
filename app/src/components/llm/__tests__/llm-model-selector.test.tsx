import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { LlmModelSelector } from "@/components/llm/llm-model-selector"
import { useAppStore } from "@/stores/app-store"

const mocks = vi.hoisted(() => ({
  balanceState: {
    balance: 10 as number | null,
    freshness: "fresh" as "unknown" | "stale" | "fresh",
    refreshing: false,
    error: null as string | null,
    verifiedAt: Date.now() as number | null,
  },
}))

vi.mock("@/stores/auth-store", () => ({
  useBalanceState: () => mocks.balanceState,
}))

describe("LlmModelSelector", () => {
  beforeEach(() => {
    Object.assign(mocks.balanceState, {
      balance: 10,
      freshness: "fresh",
      refreshing: false,
      error: null,
      verifiedAt: Date.now(),
    })
  })

  it("shows the original thinking and web-search controls for OpenAI", () => {
    const config = {
      ...useAppStore.getState().llmConfig,
      apiKeys: {
        ...useAppStore.getState().llmConfig.apiKeys,
        openai: "shared-key",
        anthropic: "shared-key",
      },
      selectedProvider: "openai" as const,
      selectedModel: "gpt-5.6-luna",
    }

    const html = renderToStaticMarkup(
      <LlmModelSelector config={config} onChange={() => undefined} variant="settings" />,
    )

    expect(html).toContain("OpenAI")
    expect(html).toContain("settings-default-provider")
    expect(html).toContain("settings-thinking-enabled")
    expect(html).toContain("settings-web-search-enabled")
    expect(html).toContain("深度思考")
    expect(html).toContain("联网搜索")
    expect(html).toContain("模型能力")
    expect(html).toContain('data-settings-capability="thinking"')
    expect(html).toContain('data-settings-capability="web-search"')
    expect(html.match(/min-h-16 w-full/g)).toHaveLength(2)
  })

  it("keeps Anthropic separate and disables unsupported web search", () => {
    const config = {
      ...useAppStore.getState().llmConfig,
      apiKeys: {
        ...useAppStore.getState().llmConfig.apiKeys,
        openai: "shared-key",
        anthropic: "shared-key",
      },
      selectedProvider: "anthropic" as const,
      selectedModel: "claude-opus-4-8",
    }

    const html = renderToStaticMarkup(
      <LlmModelSelector config={config} onChange={() => undefined} variant="settings" />,
    )

    expect(html).toContain("Anthropic")
    expect(html).toContain("settings-thinking-enabled")
    expect(html).toContain("settings-web-search-enabled")
    expect(html).toContain("disabled")
  })

  it("marks enabled capabilities as pressed for the green active state", () => {
    const config = {
      ...useAppStore.getState().llmConfig,
      apiKeys: {
        ...useAppStore.getState().llmConfig.apiKeys,
        openai: "shared-key",
        anthropic: "shared-key",
      },
      selectedProvider: "openai" as const,
      selectedModel: "gpt-5.6-luna",
      thinkingLevel: "xhigh" as const,
      webSearchEnabled: true,
    }

    const html = renderToStaticMarkup(
      <LlmModelSelector config={config} onChange={() => undefined} variant="settings" />,
    )

    expect(html.match(/aria-pressed="true"/g)).toHaveLength(2)
    expect(html).toContain("aria-pressed:text-[#287D46]")
    expect(html).toContain("hover:bg-[#EEEEEA]")
  })

  it("keeps the selected gateway model visible when the fresh balance is zero", () => {
    Object.assign(mocks.balanceState, {
      balance: 0,
      freshness: "fresh",
      verifiedAt: Date.now(),
    })
    const config = {
      ...useAppStore.getState().llmConfig,
      apiKeys: {
        ...useAppStore.getState().llmConfig.apiKeys,
        openai: "shared-key",
        anthropic: "shared-key",
      },
      selectedProvider: "openai" as const,
      selectedModel: "gpt-5.6-sol",
    }

    const html = renderToStaticMarkup(
      <LlmModelSelector config={config} onChange={() => undefined} variant="settings" />,
    )

    expect(html).toContain("OpenAI（余额不足）")
    expect(html).toContain("gpt-5.6-sol")
  })
})
