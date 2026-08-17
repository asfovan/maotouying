import { load, type Store } from "@tauri-apps/plugin-store"
import { useEffect, useState } from "react"
import * as modelCatalogApi from "@/lib/api/model-catalog"
import { getErrorMessage } from "@/lib/api-client"
import { selectLlmModel } from "@/lib/llm-thinking-config"
import {
  applyRemoteModelCatalog,
  getProviders,
} from "@/lib/zhenguo-models"
import type { DesktopModelCatalog } from "@/lib/api/model-catalog"
import type { LlmConfig } from "@/stores/app-store"

export type ModelCatalogSource = "builtin" | "cache" | "remote"

type ModelCatalogCacheSnapshot = {
  version: 1
  catalog: DesktopModelCatalog
  updatedAt: number
}

type ModelCatalogRuntimeState = {
  data: DesktopModelCatalog | null
  isLoading: boolean
  isRefreshing: boolean
  error: string | null
  source: ModelCatalogSource
  updatedAt: number | null
}

export type ModelCatalogState = ModelCatalogRuntimeState & {
  refresh: () => Promise<void>
}

const STORE_NAME = "model-catalog.json"
const CACHE_KEY = "catalog.v1"
const CACHE_VERSION = 1

let storePromise: Promise<Store> | null = null
let refreshInflight: Promise<ModelCatalogCacheSnapshot> | null = null
let hydrateInflight: Promise<void> | null = null
let warmInflight: Promise<void> | null = null
let memorySnapshot: ModelCatalogCacheSnapshot | null = null
let cacheHydrated = false
let runtimeState: ModelCatalogRuntimeState = {
  data: null,
  isLoading: false,
  isRefreshing: false,
  error: null,
  source: "builtin",
  updatedAt: null,
}
const runtimeListeners = new Set<(state: ModelCatalogRuntimeState) => void>()

function updateRuntimeState(patch: Partial<ModelCatalogRuntimeState>) {
  runtimeState = { ...runtimeState, ...patch }
  for (const listener of runtimeListeners) listener(runtimeState)
}

async function getStore(): Promise<Store> {
  if (!storePromise) {
    storePromise = load(STORE_NAME, { defaults: {}, autoSave: true }).catch((error) => {
      storePromise = null
      throw error
    })
  }
  return storePromise
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number"
    && Number.isFinite(value)
    && Number.isInteger(value)
    && value >= 0
}

export function isDesktopModelCatalog(value: unknown): value is DesktopModelCatalog {
  if (!isRecord(value) || value.version !== CACHE_VERSION || !Array.isArray(value.providers)) {
    return false
  }

  const providerIds = new Set<string>()
  let knownProviderCount = 0
  for (const provider of value.providers) {
    if (
      !isRecord(provider)
      || !isNonEmptyString(provider.id)
      || !isNonEmptyString(provider.label)
      || !isNonEmptyString(provider.default_model)
      || !Array.isArray(provider.models)
      || provider.models.length === 0
      || providerIds.has(provider.id)
    ) {
      return false
    }
    providerIds.add(provider.id)
    if (provider.id === "openai" || provider.id === "anthropic") knownProviderCount += 1

    const modelIds = new Set<string>()
    for (const model of provider.models) {
      if (
        !isRecord(model)
        || !isNonEmptyString(model.id)
        || !isNonEmptyString(model.label)
        || !isNonNegativeInteger(model.max_input_tokens)
        || !isNonNegativeInteger(model.max_output_tokens)
        || modelIds.has(model.id)
      ) {
        return false
      }
      modelIds.add(model.id)
    }
    if (!modelIds.has(provider.default_model)) return false
  }

  return knownProviderCount > 0
}

function isCacheSnapshot(value: unknown): value is ModelCatalogCacheSnapshot {
  return isRecord(value)
    && value.version === CACHE_VERSION
    && isDesktopModelCatalog(value.catalog)
    && typeof value.updatedAt === "number"
    && Number.isFinite(value.updatedAt)
}

function applySnapshot(snapshot: ModelCatalogCacheSnapshot, source: Exclude<ModelCatalogSource, "builtin">) {
  applyRemoteModelCatalog(snapshot.catalog)
  updateRuntimeState({
    data: snapshot.catalog,
    source,
    updatedAt: snapshot.updatedAt,
    error: null,
  })
}

async function readCachedSnapshot(): Promise<ModelCatalogCacheSnapshot | null> {
  if (memorySnapshot) return memorySnapshot
  const store = await getStore()
  const value = await store.get<unknown>(CACHE_KEY)
  if (!isCacheSnapshot(value)) {
    if (value !== undefined && value !== null) {
      await store.delete(CACHE_KEY)
    }
    return null
  }
  memorySnapshot = value
  return value
}

async function refreshRemoteSnapshot(): Promise<ModelCatalogCacheSnapshot> {
  if (refreshInflight) return refreshInflight
  refreshInflight = modelCatalogApi.getDesktopModelCatalog().then(async (catalog) => {
    if (!isDesktopModelCatalog(catalog)) {
      throw new Error("蜂鸟返回的模型目录格式不正确")
    }
    const snapshot: ModelCatalogCacheSnapshot = {
      version: CACHE_VERSION,
      catalog,
      updatedAt: Math.max(Date.now(), (runtimeState.updatedAt ?? 0) + 1),
    }
    memorySnapshot = snapshot
    try {
      await (await getStore()).set(CACHE_KEY, snapshot)
    } catch (cacheError) {
      if (import.meta.env.DEV) {
        console.warn("Failed to write model catalog cache:", cacheError)
      }
    }
    return snapshot
  }).finally(() => {
    refreshInflight = null
  })
  return refreshInflight
}

export function hydrateModelCatalogFromCache(): Promise<void> {
  if (cacheHydrated) return Promise.resolve()
  if (hydrateInflight) return hydrateInflight

  updateRuntimeState({ isLoading: true })
  const pending = (async () => {
    try {
      const cached = await readCachedSnapshot()
      if (cached) applySnapshot(cached, "cache")
    } catch (cacheError) {
      if (import.meta.env.DEV) {
        console.warn("Failed to read model catalog cache:", cacheError)
      }
    } finally {
      cacheHydrated = true
      updateRuntimeState({ isLoading: false })
    }
  })().finally(() => {
    if (hydrateInflight === pending) hydrateInflight = null
  })
  hydrateInflight = pending
  return pending
}

export const MODEL_CATALOG_REVALIDATE_MS = 30 * 60 * 1000

export function warmModelCatalog(force = false): Promise<void> {
  if (warmInflight) return warmInflight
  if (
    !force
    && runtimeState.source === "remote"
    && runtimeState.updatedAt !== null
    && Date.now() - runtimeState.updatedAt < MODEL_CATALOG_REVALIDATE_MS
  ) {
    return Promise.resolve()
  }

  const pending = (async () => {
    await hydrateModelCatalogFromCache()
    updateRuntimeState({ isRefreshing: true, error: null })
    try {
      const snapshot = await refreshRemoteSnapshot()
      applySnapshot(snapshot, "remote")
    } catch (requestError) {
      updateRuntimeState({ error: getErrorMessage(requestError) })
    } finally {
      updateRuntimeState({ isRefreshing: false })
    }
  })().finally(() => {
    if (warmInflight === pending) warmInflight = null
  })
  warmInflight = pending
  return pending
}

export function getModelCatalogSnapshot(): ModelCatalogRuntimeState {
  return runtimeState
}

export function reconcileLlmConfigWithModelCatalog(config: LlmConfig): LlmConfig {
  const providers = getProviders()
  let provider = providers.find((item) => item.id === config.selectedProvider)
  if (!provider) {
    provider = providers.find((item) => (
      item.credentialSource === "account-managed"
      || Boolean(config.apiKeys[item.id]?.trim())
    ))
  }
  if (!provider) return config

  const model = provider.id === config.selectedProvider
    ? config.selectedModel
    : provider.defaultModel
  const next = selectLlmModel(config, provider.id, model)
  if (
    next.selectedProvider === config.selectedProvider
    && next.selectedModel === config.selectedModel
    && next.effortLevel === config.effortLevel
    && next.thinkingLevel === config.thinkingLevel
  ) {
    return config
  }
  return next
}

export function useModelCatalog(): ModelCatalogState {
  const [state, setState] = useState(runtimeState)

  useEffect(() => {
    runtimeListeners.add(setState)
    setState(runtimeState)
    return () => {
      runtimeListeners.delete(setState)
    }
  }, [])

  useEffect(() => {
    function handleOnline() {
      void warmModelCatalog(true)
    }
    function handleRevalidate() {
      if (document.visibilityState === "hidden") return
      void warmModelCatalog()
    }

    const timer = globalThis.setInterval(handleRevalidate, MODEL_CATALOG_REVALIDATE_MS)
    window.addEventListener("online", handleOnline)
    window.addEventListener("focus", handleRevalidate)
    document.addEventListener("visibilitychange", handleRevalidate)
    return () => {
      globalThis.clearInterval(timer)
      window.removeEventListener("online", handleOnline)
      window.removeEventListener("focus", handleRevalidate)
      document.removeEventListener("visibilitychange", handleRevalidate)
    }
  }, [])

  return {
    ...state,
    refresh: () => warmModelCatalog(true),
  }
}
