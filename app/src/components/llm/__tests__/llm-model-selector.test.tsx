import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  LlmModelSelector,
  ModelCapabilityControls,
} from "@/components/llm/llm-model-selector"
import { useAppStore, type LlmConfig } from "@/stores/app-store"
import { updateSelectedModelThinkingLevel } from "@/lib/llm-thinking-config"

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
  const config = {
    ...current,
    apiKeys: {
      ...current.apiKeys,
      [provider]: "shared-key",
    },
    selectedProvider: provider,
    selectedModel: model,
    ...overrides,
  }
  return overrides.thinkingLevel === undefined
    ? config
    : updateSelectedModelThinkingLevel(config, overrides.thinkingLevel)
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

  it("shows only the three-step effort slider for GPT", () => {
    const html = renderToStaticMarkup(
      <LlmModelSelector
        config={makeConfig("openai", "gpt-5.6-luna", { thinkingLevel: "off" })}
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
    expect(html).toContain("px-2.5")
    expect(html.match(/data-slot="slider-thumb"/g)).toHaveLength(1)
    const sliderThumb = html.match(/<div[^>]*data-slot="slider-thumb"[^>]*>/)?.[0]
    expect(sliderThumb).toBeDefined()
    expect(sliderThumb).not.toContain("scale-")
    expect(sliderThumb).toContain("data-dragging:ring-4")
    expect(html).not.toContain("settings-thinking-enabled")
    expect(html).not.toContain("开启深度思考")
    expect(html).toContain("settings-web-search-enabled")
  })

  it("shows only the effort slider for Claude", () => {
    const html = renderToStaticMarkup(
      <LlmModelSelector
        config={makeConfig("anthropic", "claude-opus-4-8", {
          thinkingLevel: "off",
          webSearchEnabled: true,
        })}
        onChange={() => undefined}
        variant="settings"
      />,
    )

    expect(html).toContain("Anthropic")
    expect(html).toContain('data-reasoning-control="effort"')
    expect(html).not.toContain("settings-thinking-enabled")
    expect(html).not.toContain("开启深度思考")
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

  it("describes MiniMax reasoning_split as displaying the thinking process", () => {
    const html = renderToStaticMarkup(
      <ModelCapabilityControls
        config={makeConfig("minimax", "MiniMax-M2.7", { webSearchEnabled: true })}
        onChange={() => undefined}
        variant="settings"
      />,
    )

    expect(html).toContain('data-reasoning-control="toggle"')
    expect(html).toContain("settings-thinking-enabled")
    expect(html).toContain("展示思考过程")
    expect(html).toContain("将模型的思考内容与最终回答分开显示。")
    expect(html).not.toContain("开启深度思考")
    expect(html).toContain("当前模型不支持联网搜索")
  })

  it("shows only DeepSeek reasoning effort without a thinking toggle", () => {
    const html = renderToStaticMarkup(
      <ModelCapabilityControls
        config={makeConfig("deepseek", "deepseek-v4-pro", {
          effortLevel: "high",
          thinkingLevel: "high",
        })}
        onChange={() => undefined}
      />,
    )

    expect(html).toContain('data-reasoning-control="effort"')
    expect(html).toContain('data-model-capability="effort"')
    expect(html).toContain('data-effort-level="high"')
    expect(html).not.toContain("popover-thinking-enabled")
    expect(html).not.toContain("开启深度思考")
    expect(html).not.toContain(">xhigh<")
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
      expect(html).not.toContain("开启深度思考")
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

  it.each(["low", "high", "max"] as const)(
    "renders KIMI's supported %s reasoning effort step",
    (effortLevel) => {
      const html = renderToStaticMarkup(
        <ModelCapabilityControls
          config={makeConfig("kimi", "kimi-k3", { effortLevel })}
          onChange={() => undefined}
        />,
      )

      expect(html).toContain(`data-effort-level="${effortLevel}"`)
      expect(html).not.toContain(">xhigh<")
    },
  )

  it.each(["low", "high", "max"] as const)(
    "renders DeepSeek's supported %s reasoning effort step",
    (effortLevel) => {
      const html = renderToStaticMarkup(
        <ModelCapabilityControls
          config={makeConfig("deepseek", "deepseek-v4-flash", { effortLevel })}
          onChange={() => undefined}
        />,
      )

      expect(html).toContain(`data-effort-level="${effortLevel}"`)
      expect(html).not.toContain(">xhigh<")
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
