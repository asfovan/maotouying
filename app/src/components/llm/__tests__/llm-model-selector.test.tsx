import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  LlmModelSelector,
  ModelCapabilityControls,
} from "@/components/llm/llm-model-selector"
import { useAppStore, type LlmConfig } from "@/stores/app-store"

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
  useAuthStore: (selector: (state: {
    status: "authenticated"
    user: { id: number }
    managedKeySyncStatus: "available"
  }) => unknown) => selector({
    status: "authenticated",
    user: { id: 1 },
    managedKeySyncStatus: "available",
  }),
  useBalanceState: () => mocks.balanceState,
}))

function makeConfig(
  provider: LlmConfig["selectedProvider"],
  model: string,
  overrides: Partial<LlmConfig> = {},
): LlmConfig {
  const current = useAppStore.getState().llmConfig
  return {
    ...current,
    apiKeys: {
      ...current.apiKeys,
      [provider]: "shared-key",
    },
    selectedProvider: provider,
    selectedModel: model,
    ...overrides,
  }
}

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

  it("shows the thinking switch and three-step effort slider for GPT", () => {
    const html = renderToStaticMarkup(
      <LlmModelSelector
        config={makeConfig("openai", "gpt-5.6-luna", { thinkingLevel: "high" })}
        onChange={() => undefined}
        variant="settings"
      />,
    )

    expect(html).toContain("OpenAI")
    expect(html).toContain('data-reasoning-control="effort"')
    expect(html).toContain('data-model-capability="effort"')
    expect(html).toContain("推理强度")
    expect(html).toContain("xhigh")
    expect(html).toContain("data-horizontal:h-5")
    expect(html).toContain("bg-[#2d4739]")
    expect(html).toContain('data-slider-snap="on-release"')
    expect(html).toContain("px-1.5")
    expect(html).toContain("settings-thinking-enabled")
    expect(html).toContain("提升推理、长文分析与多步骤任务的处理能力。")
    expect(html).toMatch(/aria-checked="true"[^>]*aria-label="开启深度思考"/)
    expect(html).toContain("settings-web-search-enabled")
  })

  it("shows the thinking switch and effort slider for Claude", () => {
    const html = renderToStaticMarkup(
      <LlmModelSelector
        config={makeConfig("anthropic", "claude-opus-4-8", {
          thinkingLevel: "high",
          webSearchEnabled: true,
        })}
        onChange={() => undefined}
        variant="settings"
      />,
    )

    expect(html).toContain("Anthropic")
    expect(html).toContain('data-reasoning-control="effort"')
    expect(html).toContain("settings-thinking-enabled")
    expect(html).toMatch(/aria-checked="true"[^>]*aria-label="开启深度思考"/)
    expect(html).toContain("当前模型不支持联网搜索")
    expect(html).toContain("disabled")
  })

  it("shows thinking and web-search switches for GLM instead of an effort slider", () => {
    const html = renderToStaticMarkup(
      <LlmModelSelector
        config={makeConfig("glm", "glm-5.1", {
          thinkingLevel: "high",
          webSearchEnabled: true,
        })}
        onChange={() => undefined}
        variant="settings"
      />,
    )

    expect(html).toContain('data-reasoning-control="toggle"')
    expect(html).toContain("settings-thinking-enabled")
    expect(html).toContain("开启深度思考")
    expect(html).not.toContain('data-model-capability="effort"')
    expect(html).toContain("settings-web-search-enabled")
    expect(html).not.toContain("当前模型不支持联网搜索")
  })

  it.each([
    ["minimax", "MiniMax-M2.7"],
    ["deepseek", "deepseek-v4-pro"],
  ] as const)("shows the thinking switch and disabled search for %s", (provider, model) => {
    const html = renderToStaticMarkup(
      <ModelCapabilityControls
        config={makeConfig(provider, model, { webSearchEnabled: true })}
        onChange={() => undefined}
        variant="settings"
      />,
    )

    expect(html).toContain('data-reasoning-control="toggle"')
    expect(html).toContain("settings-thinking-enabled")
    expect(html).toContain("当前模型不支持联网搜索")
  })

  it("keeps the GPT effort slider independent while deep thinking is off", () => {
    const html = renderToStaticMarkup(
      <ModelCapabilityControls
        config={makeConfig("openai", "gpt-5.6-luna", { thinkingLevel: "off" })}
        onChange={() => undefined}
      />,
    )

    expect(html).toContain("popover-thinking-enabled")
    expect(html).toMatch(/aria-checked="false"[^>]*aria-label="开启深度思考"/)
    expect(html).toContain("独立设置模型的推理投入强度。")
    const effortSlider = html.match(/<div[^>]*role="group"[^>]*aria-label="推理强度"[^>]*>/)?.[0]
    expect(effortSlider).toBeDefined()
    expect(effortSlider).not.toContain('data-disabled=""')
    expect(effortSlider).not.toContain("aria-disabled")
  })

  it("uses the same global capability values in settings and popover controls", () => {
    const config = makeConfig("openai", "gpt-5.6-sol", {
      effortLevel: "max",
      thinkingLevel: "high",
      webSearchEnabled: true,
    })
    const settingsHtml = renderToStaticMarkup(
      <ModelCapabilityControls config={config} onChange={() => undefined} variant="settings" />,
    )
    const popoverHtml = renderToStaticMarkup(
      <ModelCapabilityControls config={config} onChange={() => undefined} />,
    )

    for (const html of [settingsHtml, popoverHtml]) {
      expect(html).toContain("max")
      expect(html).toContain("开启深度思考")
      expect(html).toContain("联网搜索")
      expect(html).toContain("允许当前模型检索公开网络信息。")
      expect(html).not.toContain("补充最新法规与资料")
      expect(html).not.toContain("当前模型不支持联网搜索")
    }
  })

  it.each(["high", "xhigh", "max"] as const)(
    "renders the selected %s effort step",
    (effortLevel) => {
      const html = renderToStaticMarkup(
        <ModelCapabilityControls
          config={makeConfig("openai", "gpt-5.6-luna", { effortLevel })}
          onChange={() => undefined}
        />,
      )

      expect(html).toContain(`data-effort-level="${effortLevel}"`)
    },
  )

  it("replaces the compact Brain and Globe actions with one model settings trigger", () => {
    const html = renderToStaticMarkup(
      <LlmModelSelector
        config={makeConfig("openai", "gpt-5.6-luna")}
        onChange={() => undefined}
      />,
    )

    expect(html).toContain('aria-label="模型设置"')
    expect(html).not.toContain('aria-label="开启深度思考"')
    expect(html).not.toContain('aria-label="开启联网搜索"')
  })

  it("keeps the selected gateway model visible when the fresh balance is zero", () => {
    Object.assign(mocks.balanceState, {
      balance: 0,
      freshness: "fresh",
      verifiedAt: Date.now(),
    })
    const html = renderToStaticMarkup(
      <LlmModelSelector
        config={makeConfig("openai", "gpt-5.6-sol")}
        onChange={() => undefined}
        variant="settings"
      />,
    )

    expect(html).toContain("OpenAI（余额不足）")
    expect(html).toContain("gpt-5.6-sol")
  })
})
