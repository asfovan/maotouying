import { load, type Store } from "@tauri-apps/plugin-store"
import {
  deleteCredential,
  getCredential,
  isCredentialStoreAvailable,
  setCredential,
} from "@/lib/secure-credential-store"

const STORE_NAME = "account.json"
const AUTH_TOKENS_KEY = "authTokens"
const AUTH_TOKENS_CREDENTIAL_KEY = "auth.tokens"
const RETIRED_CREDENTIAL_KEYS = ["auth.workflow_entitlement"] as const
const AUTH_USER_KEY = "authUser"
const API_KEYS_ACTIVE_KEY = "apiKeys.activeKeyId"
const API_KEYS_CACHE_KEY = "apiKeys.cache"
let storePromise: Promise<Store> | null = null

export type AuthTokens = {
  accessToken: string
  refreshToken: string
  expiresAt: number
}

export type AuthUser = {
  id: number
  email: string
  username: string
  displayName?: string
  is_lawyer?: boolean
  balance?: number
  balanceVerifiedAt?: number
}

function toStoredAuthUser(user: AuthUser): AuthUser {
  return {
    id: user.id,
    email: user.email,
    username: user.username,
    ...(user.displayName ? { displayName: user.displayName } : {}),
    ...(user.is_lawyer === true ? { is_lawyer: true } : {}),
    ...(typeof user.balance === "number" && Number.isFinite(user.balance)
      ? { balance: user.balance }
      : {}),
    ...(typeof user.balanceVerifiedAt === "number" && Number.isFinite(user.balanceVerifiedAt)
      ? { balanceVerifiedAt: user.balanceVerifiedAt }
      : {}),
  }
}

export type KeyCacheEntry = {
  id: number
  name: string
  keyMasked: string
  createdAt: string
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

function isAuthTokens(value: unknown): value is AuthTokens {
  if (!isRecord(value)) {
    return false
  }

  return (
    typeof value.accessToken === "string" &&
    value.accessToken.length > 0 &&
    typeof value.refreshToken === "string" &&
    value.refreshToken.length > 0 &&
    typeof value.expiresAt === "number" &&
    Number.isFinite(value.expiresAt)
  )
}

function isAuthUser(value: unknown): value is AuthUser {
  if (!isRecord(value)) {
    return false
  }

  return (
    typeof value.id === "number" &&
    Number.isFinite(value.id) &&
    typeof value.email === "string" &&
    value.email.length > 0 &&
    typeof value.username === "string"
  )
}

function isKeyCacheEntry(value: unknown): value is KeyCacheEntry {
  if (!isRecord(value)) {
    return false
  }

  return (
    typeof value.id === "number" &&
    Number.isFinite(value.id) &&
    typeof value.name === "string" &&
    typeof value.keyMasked === "string" &&
    typeof value.createdAt === "string"
  )
}

function isKeyCache(value: unknown): value is KeyCacheEntry[] {
  return Array.isArray(value) && value.every(isKeyCacheEntry)
}

async function deleteInvalidKey(key: string): Promise<void> {
  const store = await getStore()
  await store.delete(key)
}

export async function getAuthTokens(): Promise<AuthTokens | null> {
  const store = await getStore()
  if (await isCredentialStoreAvailable()) {
    const secureValue = await getCredential(AUTH_TOKENS_CREDENTIAL_KEY)
    if (secureValue) {
      try {
        const parsed = JSON.parse(secureValue) as unknown
        if (isAuthTokens(parsed)) {
          return parsed
        }
      } catch {
        // Invalid secure payload is deleted below.
      }
      await deleteCredential(AUTH_TOKENS_CREDENTIAL_KEY)
    }

    const legacyValue = await store.get(AUTH_TOKENS_KEY)
    if (isAuthTokens(legacyValue)) {
      await setCredential(
        AUTH_TOKENS_CREDENTIAL_KEY,
        JSON.stringify(legacyValue),
      )
      await store.delete(AUTH_TOKENS_KEY)
      return legacyValue
    }
    if (legacyValue !== undefined && legacyValue !== null) {
      await store.delete(AUTH_TOKENS_KEY)
    }
    return null
  }

  const value = await store.get(AUTH_TOKENS_KEY)
  if (value === undefined || value === null) {
    return null
  }
  if (isAuthTokens(value)) {
    return value
  }
  await deleteInvalidKey(AUTH_TOKENS_KEY)
  return null
}

export async function setAuthTokens(tokens: AuthTokens): Promise<void> {
  if (!isAuthTokens(tokens)) {
    throw new TypeError("Invalid auth tokens")
  }

  const store = await getStore()
  if (await isCredentialStoreAvailable()) {
    await setCredential(AUTH_TOKENS_CREDENTIAL_KEY, JSON.stringify(tokens))
    await store.delete(AUTH_TOKENS_KEY)
    return
  }
  await store.set(AUTH_TOKENS_KEY, tokens)
}

export async function clearAuthTokens(): Promise<void> {
  const store = await getStore()
  await deleteCredential(AUTH_TOKENS_CREDENTIAL_KEY)
  await store.delete(AUTH_TOKENS_KEY)
}

export async function purgeRetiredAccountCredentials(): Promise<void> {
  await Promise.all(RETIRED_CREDENTIAL_KEYS.map((key) => deleteCredential(key)))
}

export async function getAuthUser(): Promise<AuthUser | null> {
  const store = await getStore()
  const value = await store.get(AUTH_USER_KEY)
  if (value === undefined || value === null) {
    return null
  }
  if (isAuthUser(value)) {
    const sanitized = toStoredAuthUser(value)
    await store.set(AUTH_USER_KEY, sanitized)
    return sanitized
  }
  await deleteInvalidKey(AUTH_USER_KEY)
  return null
}

export async function setAuthUser(user: AuthUser): Promise<void> {
  if (!isAuthUser(user)) {
    throw new TypeError("Invalid auth user")
  }

  const store = await getStore()
  await store.set(AUTH_USER_KEY, toStoredAuthUser(user))
}

export async function getActiveKeyId(): Promise<number | null> {
  const store = await getStore()
  const value = await store.get(API_KEYS_ACTIVE_KEY)
  if (value === undefined || value === null) {
    return null
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value
  }
  await deleteInvalidKey(API_KEYS_ACTIVE_KEY)
  return null
}

export async function setActiveKeyId(id: number | null): Promise<void> {
  const store = await getStore()
  if (id === null) {
    await store.delete(API_KEYS_ACTIVE_KEY)
    return
  }
  if (!Number.isFinite(id)) {
    throw new TypeError("Invalid active key id")
  }
  await store.set(API_KEYS_ACTIVE_KEY, id)
}

export async function getKeyCache(): Promise<KeyCacheEntry[]> {
  const store = await getStore()
  const value = await store.get(API_KEYS_CACHE_KEY)
  if (value === undefined || value === null) {
    return []
  }
  if (isKeyCache(value)) {
    return value
  }
  await deleteInvalidKey(API_KEYS_CACHE_KEY)
  return []
}

export async function setKeyCache(entries: KeyCacheEntry[]): Promise<void> {
  if (!isKeyCache(entries)) {
    throw new TypeError("Invalid key cache")
  }

  const store = await getStore()
  await store.set(API_KEYS_CACHE_KEY, entries)
}

export async function clearAccount(): Promise<void> {
  await deleteCredential(AUTH_TOKENS_CREDENTIAL_KEY)
  await purgeRetiredAccountCredentials()
  const store = await getStore()
  await store.clear()
}
