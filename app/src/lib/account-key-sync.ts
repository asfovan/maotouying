import * as accountStore from "@/lib/account-store"
import * as keysApi from "@/lib/api/keys"
import { saveLlmConfig } from "@/lib/project-store"
import { useAppStore } from "@/stores/app-store"
import type { ApiKey } from "@/lib/api/keys"
import type { KeyCacheEntry } from "@/lib/account-store"

const KEY_SYNC_SETTLE_MS = 100

export type AuthKeyRotatedSource = "remote" | "local"

export async function syncManagedGatewayKeyFromAccount(
  userId: number,
  options: {
    rotatedSource?: AuthKeyRotatedSource
    requireChanged?: boolean
    isCurrent?: () => boolean
  } = {},
): Promise<boolean> {
  const page = await keysApi.list({
    status: "active",
    sort_by: "created_at",
    sort_order: "desc",
    page_size: 50,
  })

  const active = page.items[0]
  if (options.isCurrent && !options.isCurrent()) {
    return false
  }
  if (!active) {
    return false
  }

  if (options.requireChanged && !hasManagedGatewayKeyChanged(active.key)) {
    await accountStore.setActiveKeyId(active.id)
    await accountStore.setKeyCache(page.items.map(toKeyCacheEntry))
    return false
  }

  await applyManagedGatewayKey(userId, active, {
    keyCache: page.items.map(toKeyCacheEntry),
    rotatedSource: options.rotatedSource,
    isCurrent: options.isCurrent,
  })
  return true
}

function hasManagedGatewayKeyChanged(nextKey: string): boolean {
  const currentKeys = useAppStore.getState().llmConfig.apiKeys
  return currentKeys.openai !== nextKey || currentKeys.anthropic !== nextKey
}

export async function applyManagedGatewayKey(
  userId: number,
  apiKey: ApiKey,
  options: {
    keyCache?: KeyCacheEntry[]
    rotatedSource?: AuthKeyRotatedSource
    isCurrent?: () => boolean
  } = {},
): Promise<void> {
  if (options.isCurrent && !options.isCurrent()) {
    return
  }
  const current = useAppStore.getState().llmConfig
  const next = {
    ...current,
    apiKeys: {
      ...current.apiKeys,
      openai: apiKey.key,
      anthropic: apiKey.key,
    },
  }

  useAppStore.getState().setLlmConfig(next)
  await saveLlmConfig(userId, next)
  if (options.isCurrent && !options.isCurrent()) {
    return
  }
  await accountStore.setActiveKeyId(apiKey.id)
  await accountStore.setKeyCache(options.keyCache ?? [toKeyCacheEntry(apiKey)])

  if (options.rotatedSource && typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("auth:key-rotated", {
        detail: { source: options.rotatedSource },
      }),
    )
  }

  await new Promise((resolve) => setTimeout(resolve, KEY_SYNC_SETTLE_MS))
}

export function toKeyCacheEntry(apiKey: ApiKey): KeyCacheEntry {
  return {
    id: apiKey.id,
    name: apiKey.name,
    keyMasked: maskKey(apiKey.key),
    createdAt: apiKey.created_at,
  }
}

function maskKey(plain: string): string {
  if (!plain || plain.length <= 8) {
    return "***"
  }
  return `${plain.slice(0, 3)}***${plain.slice(-4)}`
}
