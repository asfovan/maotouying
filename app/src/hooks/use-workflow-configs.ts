import { load, type Store } from "@tauri-apps/plugin-store"
import { useEffect, useState } from "react"
import * as workflowsApi from "@/lib/api/workflows"
import { getErrorMessage } from "@/lib/api-client"
import type { WorkflowConfig } from "@/lib/api/workflows"

export type WorkflowCatalogSource = "builtin" | "cache" | "remote"

type WorkflowCatalogSnapshot = {
  version: 1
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
  refresh: () => Promise<void>
}

type WorkflowCatalogRuntimeState = Omit<WorkflowConfigsState, "refresh">

const STORE_NAME = "workflow-catalog.json"
const CACHE_KEY = "catalog.v1"
const CACHE_VERSION = 1

export const BUILTIN_WORKFLOW_CONFIGS: WorkflowConfig[] = [
  {
    key: "contract_review",
    vip_only: false,
    is_free: true,
    triggerable_in_chat: true,
    official: true,
    sort_order: 10,
    enabled: true,
  },
  {
    key: "evidence_book",
    vip_only: false,
    is_free: true,
    triggerable_in_chat: false,
    official: true,
    sort_order: 20,
    enabled: true,
  },
  {
    key: "timeline",
    vip_only: false,
    is_free: true,
    triggerable_in_chat: true,
    official: true,
    sort_order: 30,
    enabled: true,
  },
  {
    key: "document_desensitization",
    vip_only: false,
    is_free: true,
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
    && typeof value.vip_only === "boolean"
    && typeof value.is_free === "boolean"
    && typeof value.triggerable_in_chat === "boolean"
    && typeof value.official === "boolean"
    && typeof value.sort_order === "number"
    && Number.isFinite(value.sort_order)
    && (value.enabled === undefined || typeof value.enabled === "boolean")
}

function isCatalogSnapshot(value: unknown): value is WorkflowCatalogSnapshot {
  return isRecord(value)
    && value.version === CACHE_VERSION
    && Array.isArray(value.configs)
    && value.configs.every(isWorkflowConfig)
    && typeof value.updatedAt === "number"
    && Number.isFinite(value.updatedAt)
}

export function mergeWorkflowConfigs(configs: WorkflowConfig[]): WorkflowConfig[] {
  const knownKeys = new Set(BUILTIN_WORKFLOW_CONFIGS.map((item) => item.key))
  const byKey = new Map(BUILTIN_WORKFLOW_CONFIGS.map((item) => [item.key, { ...item }]))
  for (const config of configs) {
    if (!knownKeys.has(config.key) || !isWorkflowConfig(config)) continue
    byKey.set(config.key, {
      ...byKey.get(config.key),
      ...config,
      enabled: config.enabled ?? true,
    } as WorkflowConfig)
  }
  return [...byKey.values()].sort((left, right) => (
    left.sort_order - right.sort_order || left.key.localeCompare(right.key)
  ))
}

async function readCachedSnapshot(): Promise<WorkflowCatalogSnapshot | null> {
  if (memorySnapshot) return memorySnapshot
  const store = await getStore()
  const value = await store.get<unknown>(CACHE_KEY)
  if (!isCatalogSnapshot(value)) {
    if (value !== undefined && value !== null) {
      await store.delete(CACHE_KEY)
    }
    return null
  }
  memorySnapshot = {
    ...value,
    configs: mergeWorkflowConfigs(value.configs),
  }
  return memorySnapshot
}

async function refreshRemoteSnapshot(): Promise<WorkflowCatalogSnapshot> {
  if (inflight) return inflight
  inflight = workflowsApi.getWorkflowConfigs().then(async (configs) => {
    const snapshot: WorkflowCatalogSnapshot = {
      version: CACHE_VERSION,
      configs: mergeWorkflowConfigs(configs),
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

export function warmWorkflowConfigs(force = false): Promise<void> {
  if (warmInflight) return warmInflight
  if (!force && cacheHydrated && runtimeState.source === "remote") {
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
    function handleOnline() {
      if (runtimeState.error) {
        void warmWorkflowConfigs(true)
      }
    }

    window.addEventListener("online", handleOnline)
    return () => window.removeEventListener("online", handleOnline)
  }, [])

  return {
    ...state,
    refresh: () => warmWorkflowConfigs(true),
  }
}
