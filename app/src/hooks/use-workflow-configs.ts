import { load, type Store } from "@tauri-apps/plugin-store"
import { useEffect, useState } from "react"
import * as workflowsApi from "@/lib/api/workflows"
import { getErrorMessage } from "@/lib/api-client"
import type { WorkflowConfig } from "@/lib/api/workflows"

export type WorkflowCatalogSource = "builtin" | "cache" | "remote"

type WorkflowCatalogSnapshot = {
  version: 2
  configs: WorkflowConfig[]
  updatedAt: number
}

type WorkflowConfigsState = {
  data: WorkflowConfig[]
  isLoading: boolean
  isRefreshing: boolean
  error: string | null
  source: WorkflowCatalogSource
  updatedAt: number | null
  authorizationReady: boolean
  refresh: () => Promise<void>
}

type WorkflowCatalogRuntimeState = Omit<WorkflowConfigsState, "refresh">

const STORE_NAME = "workflow-catalog.json"
const CACHE_KEY = "catalog.v2"
const LEGACY_CACHE_KEY = "catalog.v1"
const CACHE_VERSION = 2

export const BUILTIN_WORKFLOW_CONFIGS: WorkflowConfig[] = [
  {
    key: "contract_review",
    triggerable_in_chat: true,
    official: true,
    sort_order: 10,
    enabled: true,
  },
  {
    key: "evidence_book",
    triggerable_in_chat: false,
    official: true,
    sort_order: 20,
    enabled: true,
  },
  {
    key: "timeline",
    triggerable_in_chat: true,
    official: true,
    sort_order: 30,
    enabled: true,
  },
  {
    key: "document_desensitization",
    triggerable_in_chat: true,
    official: true,
    sort_order: 40,
    enabled: true,
  },
]

let storePromise: Promise<Store> | null = null
let inflight: Promise<WorkflowCatalogSnapshot> | null = null
let memorySnapshot: WorkflowCatalogSnapshot | null = null
let warmInflight: Promise<void> | null = null
let cacheHydrated = false
let runtimeState: WorkflowCatalogRuntimeState = {
  data: BUILTIN_WORKFLOW_CONFIGS,
  isLoading: false,
  isRefreshing: false,
  error: null,
  source: "builtin",
  updatedAt: null,
  authorizationReady: false,
}
const runtimeListeners = new Set<(state: WorkflowCatalogRuntimeState) => void>()

function updateRuntimeState(patch: Partial<WorkflowCatalogRuntimeState>) {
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

function isWorkflowConfig(value: unknown): value is WorkflowConfig {
  return isRecord(value)
    && typeof value.key === "string"
    && typeof value.triggerable_in_chat === "boolean"
    && typeof value.official === "boolean"
    && typeof value.sort_order === "number"
    && Number.isFinite(value.sort_order)
    && typeof value.enabled === "boolean"
}

function isCatalogSnapshot(value: unknown): value is WorkflowCatalogSnapshot {
  return isRecord(value)
    && value.version === CACHE_VERSION
    && Array.isArray(value.configs)
    && value.configs.every(isWorkflowConfig)
    && typeof value.updatedAt === "number"
    && Number.isFinite(value.updatedAt)
}

export function mergeWorkflowConfigs(
  configs: WorkflowConfig[],
  missingRemoteConfigsAreDisabled = false,
): WorkflowConfig[] {
  const knownKeys = new Set(BUILTIN_WORKFLOW_CONFIGS.map((item) => item.key))
  const byKey = new Map(BUILTIN_WORKFLOW_CONFIGS.map((item) => [
    item.key,
    {
      ...item,
      enabled: missingRemoteConfigsAreDisabled ? false : item.enabled,
    },
  ]))
  for (const config of configs) {
    if (!knownKeys.has(config.key) || !isWorkflowConfig(config)) continue
    byKey.set(config.key, {
      ...byKey.get(config.key),
      ...config,
    } as WorkflowConfig)
  }
  return [...byKey.values()].sort((left, right) => (
    left.sort_order - right.sort_order || left.key.localeCompare(right.key)
  ))
}

async function readCachedSnapshot(): Promise<WorkflowCatalogSnapshot | null> {
  if (memorySnapshot) return memorySnapshot
  const store = await getStore()
  await store.delete(LEGACY_CACHE_KEY)
  const value = await store.get<unknown>(CACHE_KEY)
  if (!isCatalogSnapshot(value)) {
    if (value !== undefined && value !== null) {
      await store.delete(CACHE_KEY)
    }
    return null
  }
  memorySnapshot = {
    ...value,
    configs: mergeWorkflowConfigs(value.configs, true),
  }
  return memorySnapshot
}

async function refreshRemoteSnapshot(): Promise<WorkflowCatalogSnapshot> {
  if (inflight) return inflight
  inflight = workflowsApi.getWorkflowConfigs().then(async (configs) => {
    const snapshot: WorkflowCatalogSnapshot = {
      version: CACHE_VERSION,
      configs: mergeWorkflowConfigs(configs, true),
      updatedAt: Date.now(),
    }
    memorySnapshot = snapshot
    await (await getStore()).set(CACHE_KEY, snapshot)
    return snapshot
  }).finally(() => {
    inflight = null
  })
  return inflight
}

// 非 React 调用方(聊天命令解析等)读取当前目录快照;不触发刷新。
export function getWorkflowConfigsSnapshot(): WorkflowConfig[] {
  return runtimeState.data
}

/**
 * 目录同时承担运营下线开关，取到之后不能一直吃本地快照：
 * 超过这个间隔就重新拉一次，让下线在会话中途也能生效，不必等应用重启。
 */
export const WORKFLOW_CATALOG_REVALIDATE_MS = 30 * 60 * 1000

export function warmWorkflowConfigs(force = false): Promise<void> {
  if (warmInflight) return warmInflight
  if (
    !force
    && cacheHydrated
    && runtimeState.source === "remote"
    && runtimeState.updatedAt !== null
    && Date.now() - runtimeState.updatedAt < WORKFLOW_CATALOG_REVALIDATE_MS
  ) {
    return Promise.resolve()
  }

  const pending = (async () => {
    if (!cacheHydrated) {
      cacheHydrated = true
      try {
        const cached = await readCachedSnapshot()
        if (cached) {
          updateRuntimeState({
            data: cached.configs,
            source: "cache",
            updatedAt: cached.updatedAt,
            authorizationReady: true,
          })
        }
      } catch (cacheError) {
        if (import.meta.env.DEV) {
          console.warn("Failed to read workflow catalog cache:", cacheError)
        }
      }
    }

    updateRuntimeState({ isRefreshing: true, error: null })
    try {
      const snapshot = await refreshRemoteSnapshot()
      updateRuntimeState({
        data: snapshot.configs,
        source: "remote",
        updatedAt: snapshot.updatedAt,
        authorizationReady: true,
      })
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

export function useWorkflowConfigs(): WorkflowConfigsState {
  const [state, setState] = useState(runtimeState)

  useEffect(() => {
    runtimeListeners.add(setState)
    setState(runtimeState)
    return () => {
      runtimeListeners.delete(setState)
    }
  }, [])

  useEffect(() => {
    // 恢复联网立刻重试；回到前台和定时器则交给 TTL 判断要不要真的发请求。
    function handleOnline() {
      void warmWorkflowConfigs(true)
    }
    function handleRevalidate() {
      if (document.visibilityState === "hidden") return
      void warmWorkflowConfigs()
    }

    const timer = globalThis.setInterval(handleRevalidate, WORKFLOW_CATALOG_REVALIDATE_MS)
    window.addEventListener("online", handleOnline)
    document.addEventListener("visibilitychange", handleRevalidate)
    return () => {
      globalThis.clearInterval(timer)
      window.removeEventListener("online", handleOnline)
      document.removeEventListener("visibilitychange", handleRevalidate)
    }
  }, [])

  return {
    ...state,
    refresh: () => warmWorkflowConfigs(true),
  }
}

export function getWorkflowCatalogAuthorizationSnapshot(): Pick<
  WorkflowCatalogRuntimeState,
  "data" | "authorizationReady" | "error"
> {
  return {
    data: runtimeState.data,
    authorizationReady: runtimeState.authorizationReady,
    error: runtimeState.error,
  }
}
