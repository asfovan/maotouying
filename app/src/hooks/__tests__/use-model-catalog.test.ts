import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  getDesktopModelCatalog: vi.fn(),
  storeValues: new Map<string, unknown>(),
}))

vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({
    get: async (key: string) => mocks.storeValues.get(key),
    set: async (key: string, value: unknown) => void mocks.storeValues.set(key, value),
    delete: async (key: string) => void mocks.storeValues.delete(key),
  }),
}))

vi.mock("@/lib/api/model-catalog", () => ({
  getDesktopModelCatalog: () => mocks.getDesktopModelCatalog(),
}))

function catalog(modelId: string) {
  return {
    version: 1,
    providers: [{
      id: "openai",
      label: "OpenAI",
      default_model: modelId,
      models: [{
        id: modelId,
        label: modelId,
        max_input_tokens: 0,
        max_output_tokens: 0,
      }],
    }],
  }
}

describe("desktop model catalog cache", () => {
  beforeEach(() => {
    vi.resetModules()
    mocks.storeValues.clear()
    mocks.getDesktopModelCatalog.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("hydrates a cached remote-only model before LLM config normalization", async () => {
    mocks.storeValues.set("catalog.v1", {
      version: 1,
      catalog: catalog("gpt-cached"),
      updatedAt: 100,
    })

    const modelCatalog = await import("@/hooks/use-model-catalog")
    await modelCatalog.hydrateModelCatalogFromCache()
    const models = await import("@/lib/zhenguo-models")

    expect(models.normalizeModel("openai", "gpt-cached")).toBe("gpt-cached")
    expect(modelCatalog.getModelCatalogSnapshot()).toMatchObject({
      source: "cache",
      updatedAt: 100,
    })
  })

  it("keeps the cached catalog when the remote refresh fails", async () => {
    mocks.storeValues.set("catalog.v1", {
      version: 1,
      catalog: catalog("gpt-cached"),
      updatedAt: 100,
    })
    mocks.getDesktopModelCatalog.mockRejectedValue(new Error("offline"))

    const modelCatalog = await import("@/hooks/use-model-catalog")
    await modelCatalog.warmModelCatalog()
    const models = await import("@/lib/zhenguo-models")

    expect(models.getProvider("openai").defaultModel).toBe("gpt-cached")
    expect(modelCatalog.getModelCatalogSnapshot()).toMatchObject({
      source: "cache",
    })
    expect(modelCatalog.getModelCatalogSnapshot().error).not.toBeNull()
  })

  it("rejects malformed cache data and keeps the built-in catalog", async () => {
    mocks.storeValues.set("catalog.v1", {
      version: 1,
      catalog: {
        version: 1,
        providers: [{
          id: "openai",
          label: "OpenAI",
          default_model: "missing",
          models: [],
        }],
      },
      updatedAt: 100,
    })

    const modelCatalog = await import("@/hooks/use-model-catalog")
    await modelCatalog.hydrateModelCatalogFromCache()
    const models = await import("@/lib/zhenguo-models")

    expect(mocks.storeValues.has("catalog.v1")).toBe(false)
    expect(models.getProvider("openai").defaultModel).toBe("gpt-5.6-terra")
    expect(modelCatalog.getModelCatalogSnapshot().source).toBe("builtin")
  })

  it("reconciles a removed provider to the first available managed provider", async () => {
    const models = await import("@/lib/zhenguo-models")
    models.applyRemoteModelCatalog({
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
    const { DEFAULT_LLM_CONFIG } = await import("@/stores/app-store")
    const { reconcileLlmConfigWithModelCatalog } = await import("@/hooks/use-model-catalog")

    expect(reconcileLlmConfigWithModelCatalog({
      ...DEFAULT_LLM_CONFIG,
      apiKeys: { ...DEFAULT_LLM_CONFIG.apiKeys },
      selectedProvider: "openai",
      selectedModel: "gpt-5.6-luna",
    })).toMatchObject({
      selectedProvider: "anthropic",
      selectedModel: "claude-next",
    })
  })

  it("reuses a fresh remote catalog and refreshes it after the TTL", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-08-17T00:00:00Z"))
    mocks.getDesktopModelCatalog.mockResolvedValue(catalog("gpt-remote"))
    const modelCatalog = await import("@/hooks/use-model-catalog")

    await modelCatalog.warmModelCatalog()
    await modelCatalog.warmModelCatalog()
    expect(mocks.getDesktopModelCatalog).toHaveBeenCalledOnce()

    vi.setSystemTime(Date.now() + modelCatalog.MODEL_CATALOG_REVALIDATE_MS + 1)
    await modelCatalog.warmModelCatalog()
    expect(mocks.getDesktopModelCatalog).toHaveBeenCalledTimes(2)
  })
})
