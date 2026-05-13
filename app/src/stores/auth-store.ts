import { create } from "zustand"
import * as accountStore from "@/lib/account-store"
import * as authApi from "@/lib/api/auth"
import * as keysApi from "@/lib/api/keys"
import * as userApi from "@/lib/api/user"
import { ApiError, getErrorMessage } from "@/lib/api-client"
import { saveLlmConfig } from "@/lib/project-store"
import { useAppStore } from "@/stores/app-store"
import { showToast } from "@/stores/toast-store"
import type { AuthTokens, AuthUser, KeyCacheEntry } from "@/lib/account-store"
import type { ApiKey } from "@/lib/api/keys"
import type {
  ForgotPasswordRequest,
  ForgotPasswordResponse,
  RegisterRequest,
  TwoFactorChallenge,
} from "@/lib/api/auth"

export type AuthStatus = "idle" | "authenticating" | "authenticated" | "unauthenticated"

export type AuthKeyRotatedEventDetail = {
  source: "remote" | "local"
}

interface AuthState {
  status: AuthStatus
  accessToken: string | null
  refreshToken: string | null
  expiresAt: number | null
  user: AuthUser | null
  error: string | null
  hydrate: () => Promise<void>
  login: (email: string, password: string, turnstileToken?: string) => Promise<void>
  register: (req: RegisterRequest) => Promise<void>
  forgotPassword: (req: ForgotPasswordRequest) => Promise<ForgotPasswordResponse>
  syncActiveKey: () => Promise<void>
  changePassword: (oldPassword: string, newPassword: string) => Promise<void>
  logout: () => Promise<void>
  setSession: (tokens: AuthTokens, user: AuthUser | null) => Promise<void>
  clearSession: () => Promise<void>
}

const INITIAL_AUTH_STATE = {
  status: "idle" as AuthStatus,
  accessToken: null,
  refreshToken: null,
  expiresAt: null,
  user: null,
  error: null,
}

let authEventsBound = false
const KEY_SYNC_SETTLE_MS = 100

export class TwoFactorRequiredError extends Error {
  challenge: TwoFactorChallenge

  constructor(challenge: TwoFactorChallenge) {
    super("当前账号启用了 2FA,请回 web 端关闭 2FA 或等待版本支持")
    this.name = "TwoFactorRequiredError"
    this.challenge = challenge
  }
}

export const useAuthStore = create<AuthState>((set, get) => ({
  ...INITIAL_AUTH_STATE,

  hydrate: async () => {
    const [tokens, cachedUser] = await Promise.all([
      accountStore.getAuthTokens(),
      accountStore.getAuthUser(),
    ])

    if (!tokens) {
      set({ ...INITIAL_AUTH_STATE, status: "unauthenticated" })
      return
    }

    set({
      status: "authenticating",
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
      user: cachedUser,
      error: null,
    })

    try {
      const user = await authApi.me()
      const current = get()
      const activeTokens =
        current.accessToken && current.refreshToken && current.expiresAt
          ? {
              accessToken: current.accessToken,
              refreshToken: current.refreshToken,
              expiresAt: current.expiresAt,
          }
          : tokens
      await persistSession(activeTokens, user)
      set({
        status: "authenticating",
        accessToken: activeTokens.accessToken,
        refreshToken: activeTokens.refreshToken,
        expiresAt: activeTokens.expiresAt,
        user,
        error: null,
      })
      await get().syncActiveKey()
      set({ status: "authenticated", error: null })
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await get().clearSession()
        return
      }

      set({
        status: "authenticated",
        user: cachedUser,
        error: getErrorMessage(error),
      })
    }
  },

  login: async (email, password, turnstileToken) => {
    set({ status: "authenticating", error: null })

    try {
      const response = await authApi.login({
        email,
        password,
        ...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
      })

      if (authApi.isTwoFactorChallenge(response)) {
        throw new TwoFactorRequiredError(response)
      }

      const tokens = authApi.tokensFromLoginResponse(response)
      await persistSession(tokens, response.user)
      set({
        status: "authenticating",
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt,
        user: response.user,
        error: null,
      })
      await get().syncActiveKey()
      set({ status: "authenticated", error: null })
    } catch (error) {
      set({
        status: "unauthenticated",
        error: getErrorMessage(error),
      })
      throw error
    }
  },

  register: async (req) => {
    set({ status: "authenticating", error: null })

    try {
      const response = await authApi.register(req)
      const tokens = authApi.tokensFromLoginResponse(response)
      await persistSession(tokens, response.user)
      set({
        status: "authenticating",
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt,
        user: response.user,
        error: null,
      })
      await get().syncActiveKey()
      set({ status: "authenticated", error: null })
    } catch (error) {
      set({
        status: "unauthenticated",
        error: getErrorMessage(error),
      })
      throw error
    }
  },

  forgotPassword: async (req) => authApi.forgotPassword(req),

  syncActiveKey: async () => {
    await syncActiveKeyFromAccount()
  },

  changePassword: async (oldPassword, newPassword) => {
    await userApi.changePassword({
      old_password: oldPassword,
      new_password: newPassword,
    })
    showToast("密码已修改,请重新登录", "success")
    await get().logout()
  },

  logout: async () => {
    const refreshToken = get().refreshToken
    try {
      await authApi.logout(refreshToken ?? undefined)
    } catch {
      // Local logout must complete even if the server cannot be reached.
    }
    await get().clearSession()
  },

  setSession: async (tokens, user) => {
    await persistSession(tokens, user)

    set({
      status: get().status === "authenticating" ? "authenticating" : "authenticated",
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
      user,
      error: null,
    })
  },

  clearSession: async () => {
    await accountStore.clearAccount()
    await clearManagedGatewayKeys()
    set({ ...INITIAL_AUTH_STATE, status: "unauthenticated" })
  },
}))

async function persistSession(tokens: AuthTokens, user: AuthUser | null): Promise<void> {
  await accountStore.setAuthTokens(tokens)
  if (user) {
    await accountStore.setAuthUser(user)
  }
}

async function syncActiveKeyFromAccount(): Promise<void> {
  try {
    const page = await keysApi.list({
      status: "active",
      sort_by: "created_at",
      sort_order: "desc",
      page_size: 50,
    })

    const active = page.items[0]
    if (!active) {
      showToast("当前账号没有可用的 API Key,请联系管理员", "warning")
      return
    }

    const current = useAppStore.getState().llmConfig
    const next = {
      ...current,
      apiKeys: {
        ...current.apiKeys,
        openai: active.key,
        anthropic: active.key,
      },
    }

    useAppStore.getState().setLlmConfig(next)
    await saveLlmConfig(next)
    await accountStore.setActiveKeyId(active.id)
    await accountStore.setKeyCache(page.items.map(toKeyCacheEntry))
    await new Promise((resolve) => setTimeout(resolve, KEY_SYNC_SETTLE_MS))
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      throw error
    }
    showToast(`同步 API Key 失败：${getErrorMessage(error)}`, "error")
  }
}

function toKeyCacheEntry(apiKey: ApiKey): KeyCacheEntry {
  return {
    id: apiKey.id,
    name: apiKey.name,
    keyMasked: maskKey(apiKey.key),
    createdAt: apiKey.created_at,
  }
}

function maskKey(plain: string): string {
  if (plain.length <= 8) {
    return "***"
  }
  return `${plain.slice(0, 3)}***${plain.slice(-4)}`
}

async function clearManagedGatewayKeys(): Promise<void> {
  try {
    const current = useAppStore.getState().llmConfig
    const next = {
      ...current,
      apiKeys: {
        ...current.apiKeys,
        openai: "",
        anthropic: "",
      },
    }
    useAppStore.getState().setLlmConfig(next)
    await saveLlmConfig(next)
  } catch (error) {
    console.error("Failed to clear managed gateway keys:", error)
  }
}

function bindAuthEvents(): void {
  if (authEventsBound || typeof window === "undefined") {
    return
  }

  window.addEventListener("auth:logged-out", () => {
    void useAuthStore.getState().clearSession()
  })
  authEventsBound = true
}

bindAuthEvents()

declare global {
  interface Window {
    __authStore?: typeof useAuthStore
    __authApi?: typeof authApi
    __accountStore?: typeof accountStore
  }

  interface WindowEventMap {
    "auth:logged-out": CustomEvent<void>
    "auth:key-rotated": CustomEvent<AuthKeyRotatedEventDetail>
  }
}

if (import.meta.env.DEV && typeof window !== "undefined") {
  window.__authStore = useAuthStore
  window.__authApi = authApi
  window.__accountStore = accountStore
}
