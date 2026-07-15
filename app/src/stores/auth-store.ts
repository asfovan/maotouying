import { create } from "zustand"
import * as accountStore from "@/lib/account-store"
import * as authApi from "@/lib/api/auth"
import * as userApi from "@/lib/api/user"
import { syncManagedGatewayKeyFromAccount, type AuthKeyRotatedSource } from "@/lib/account-key-sync"
import { ApiError, getErrorMessage } from "@/lib/api-client"
import { saveLlmConfig } from "@/lib/project-store"
import { useAppStore } from "@/stores/app-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import type { AuthTokens, AuthUser } from "@/lib/account-store"
import type {
  ForgotPasswordRequest,
  ForgotPasswordResponse,
  RegisterRequest,
  TwoFactorChallenge,
} from "@/lib/api/auth"
import type { UserProfile } from "@/lib/api/user"

export type AuthStatus = "idle" | "authenticating" | "authenticated" | "unauthenticated"

export type AuthKeyRotatedEventDetail = {
  source: AuthKeyRotatedSource
}

interface AuthState {
  generation: number
  status: AuthStatus
  accessToken: string | null
  refreshToken: string | null
  expiresAt: number | null
  user: AuthUser | null
  profile: UserProfile | null
  error: string | null
  loginDialogOpen: boolean
  setLoginDialogOpen: (open: boolean) => void
  ensureAuthenticated: (reason?: string) => Promise<boolean>
  hydrate: () => Promise<void>
  refreshUser: () => Promise<AuthUser | null>
  refreshProfile: () => Promise<UserProfile | null>
  login: (email: string, password: string, turnstileToken?: string) => Promise<void>
  register: (req: RegisterRequest) => Promise<void>
  forgotPassword: (req: ForgotPasswordRequest) => Promise<ForgotPasswordResponse>
  syncActiveKey: () => Promise<void>
  changePassword: (oldPassword: string, newPassword: string) => Promise<void>
  logout: () => Promise<void>
  setSession: (
    tokens: AuthTokens,
    user: AuthUser | null,
    guard?: { generation: number; refreshToken: string },
  ) => Promise<boolean>
  clearSession: () => Promise<void>
}

const INITIAL_AUTH_STATE = {
  generation: 0,
  status: "idle" as AuthStatus,
  accessToken: null,
  refreshToken: null,
  expiresAt: null,
  user: null,
  profile: null,
  error: null,
}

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
  loginDialogOpen: false,

  setLoginDialogOpen: (open) => set({ loginDialogOpen: open }),

  ensureAuthenticated: async (reason) => {
    const current = get()

    if (current.status === "authenticated") {
      return true
    }

    if (current.status === "authenticating") {
      await waitUntilAuthSettled()
      return get().ensureAuthenticated(reason)
    }

    if (reason && import.meta.env.DEV) {
      console.debug("Authentication required:", reason)
    }

    if (!current.loginDialogOpen) {
      set({ loginDialogOpen: true })
    }

    return new Promise<boolean>((resolve) => {
      let settled = false
      const unsubscribe = useAuthStore.subscribe((state) => {
        if (state.status === "authenticated") {
          settle(true)
        } else if (!state.loginDialogOpen) {
          settle(false)
        }
      })

      function settle(value: boolean) {
        if (settled) {
          return
        }
        settled = true
        unsubscribe()
        resolve(value)
      }

      const next = get()
      if (next.status === "authenticated") {
        settle(true)
      } else if (!next.loginDialogOpen) {
        settle(false)
      }
    })
  },

  hydrate: async () => {
    const generation = get().generation + 1
    set({ generation, status: "authenticating", error: null })

    const [tokens, cachedUser] = await Promise.all([
      accountStore.getAuthTokens(),
      accountStore.getAuthUser(),
    ])

    if (get().generation !== generation) {
      return
    }

    if (!tokens) {
      set({ ...INITIAL_AUTH_STATE, generation, status: "unauthenticated" })
      return
    }

    set({
      status: "authenticating",
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
      user: cachedUser,
      profile: null,
      error: null,
    })

    try {
      const user = await authApi.me()
      if (get().generation !== generation) {
        return
      }
      const current = get()
      const activeTokens =
        current.accessToken && current.refreshToken && current.expiresAt
          ? {
              accessToken: current.accessToken,
              refreshToken: current.refreshToken,
              expiresAt: current.expiresAt,
          }
          : tokens
      if (!(await persistSessionIfCurrent(activeTokens, user, generation))) {
        return
      }
      set({
        status: "authenticating",
        accessToken: activeTokens.accessToken,
        refreshToken: activeTokens.refreshToken,
        expiresAt: activeTokens.expiresAt,
        user,
        profile: null,
        error: null,
      })
      await get().syncActiveKey()
      if (get().generation !== generation) {
        return
      }
      set({ status: "authenticated", error: null })
    } catch (error) {
      if (get().generation !== generation) {
        return
      }
      if (error instanceof ApiError && error.status === 401) {
        await get().clearSession()
        return
      }

      set({
        status: "authenticated",
        user: cachedUser,
        profile: null,
        error: getErrorMessage(error),
      })
    }
  },

  refreshUser: async () => {
    if (get().status !== "authenticated") {
      return null
    }

    try {
      const user = await authApi.me()
      await persistUser(user)
      set({ user, error: null })
      return user
    } catch (error) {
      showToast(getErrorMessage(error), "warning")
      return null
    }
  },

  refreshProfile: async () => {
    if (get().status !== "authenticated") {
      return null
    }

    try {
      const profile = await userApi.getProfile()
      set({ profile, error: null })
      return profile
    } catch (error) {
      showToast(getErrorMessage(error), "warning")
      return null
    }
  },

  login: async (email, password, turnstileToken) => {
    const generation = get().generation + 1
    set({ generation, status: "authenticating", profile: null, error: null })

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
      if (!(await persistSessionIfCurrent(tokens, response.user, generation))) {
        return
      }
      set({
        status: "authenticating",
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt,
        user: response.user,
        profile: null,
        error: null,
      })
      await get().syncActiveKey()
      if (get().generation !== generation) {
        return
      }
      set({ status: "authenticated", error: null })
    } catch (error) {
      if (import.meta.env.DEV) {
        console.error("Login failed:", error)
      }
      if (get().generation === generation) {
        set({
          status: "unauthenticated",
          error: getErrorMessage(error),
        })
      }
      throw error
    }
  },

  register: async (req) => {
    const generation = get().generation + 1
    set({ generation, status: "authenticating", profile: null, error: null })

    try {
      const response = await authApi.register(req)
      const tokens = authApi.tokensFromLoginResponse(response)
      if (!(await persistSessionIfCurrent(tokens, response.user, generation))) {
        return
      }
      set({
        status: "authenticating",
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt,
        user: response.user,
        profile: null,
        error: null,
      })
      await get().syncActiveKey()
      if (get().generation !== generation) {
        return
      }
      set({ status: "authenticated", error: null })
    } catch (error) {
      if (import.meta.env.DEV) {
        console.error("Register failed:", error)
      }
      if (get().generation === generation) {
        set({
          status: "unauthenticated",
          error: getErrorMessage(error),
        })
      }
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
    await get().clearSession()
    try {
      await authApi.logout(refreshToken ?? undefined)
    } catch {
      // Local logout must complete even if the server cannot be reached.
    }
  },

  setSession: async (tokens, user, guard) => {
    const isCurrent = () => (
      !guard || (
        get().generation === guard.generation &&
        get().refreshToken === guard.refreshToken &&
        get().status !== "unauthenticated"
      )
    )
    if (!isCurrent()) {
      return false
    }

    const committed = await enqueueAuthPersistence(async () => {
      if (!isCurrent()) {
        return false
      }
      await persistSession(tokens, user)
      if (!isCurrent()) {
        return false
      }
      return true
    })
    if (!committed || !isCurrent()) {
      return false
    }

    set({
      status: get().status === "authenticating" ? "authenticating" : "authenticated",
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
      user,
      error: null,
    })
    return true
  },

  clearSession: async () => {
    const generation = get().generation + 1
    set({
      ...INITIAL_AUTH_STATE,
      generation,
      status: "unauthenticated",
      loginDialogOpen: false,
    })
    await enqueueAuthPersistence(() => accountStore.clearAccount())
    if (get().generation === generation) {
      await clearManagedGatewayKeys()
    }
  },
}))

export const useIsLawyer = () => useAuthStore((state) => state.user?.is_lawyer === true)
export const useIsVip = () =>
  useAuthStore((state) => state.user?.subscription?.is_vip === true)
export const useVipExpiresAt = () =>
  useAuthStore((state) => state.user?.subscription?.vip_expires_at ?? null)
export const useProfile = () => useAuthStore((state) => state.profile)
export const useBalance = () => useAuthStore((state) => state.profile?.balance ?? null)

async function persistSession(tokens: AuthTokens, user: AuthUser | null): Promise<void> {
  await accountStore.setAuthTokens(tokens)
  if (user) {
    await persistUser(user)
  }
}

async function persistSessionIfCurrent(
  tokens: AuthTokens,
  user: AuthUser | null,
  generation: number,
): Promise<boolean> {
  return enqueueAuthPersistence(async () => {
    if (useAuthStore.getState().generation !== generation) {
      return false
    }
    await persistSession(tokens, user)
    return useAuthStore.getState().generation === generation
  })
}

async function persistUser(user: AuthUser): Promise<void> {
  await accountStore.setAuthUser(user)
}

let authPersistenceQueue = Promise.resolve()

function enqueueAuthPersistence<T>(operation: () => Promise<T>): Promise<T> {
  const result = authPersistenceQueue.catch(() => {}).then(operation)
  authPersistenceQueue = result.then(() => undefined, () => undefined)
  return result
}

function waitUntilAuthSettled(): Promise<void> {
  if (useAuthStore.getState().status !== "authenticating") {
    return Promise.resolve()
  }

  return new Promise((resolve) => {
    const unsubscribe = useAuthStore.subscribe((state) => {
      if (state.status !== "authenticating") {
        unsubscribe()
        resolve()
      }
    })
  })
}

async function syncActiveKeyFromAccount(): Promise<void> {
  try {
    const synced = await syncManagedGatewayKeyFromAccount()
    if (!synced) {
      showToast("当前账号没有可用的 API Key,请联系管理员", "warning")
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      throw error
    }
    showErrorToast(error, { operation: "同步 API Key" })
  }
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
    if (import.meta.env.DEV) {
      console.error("Failed to clear managed gateway keys:", error)
    }
  }
}

function bindAuthEvents(): void {
  if (typeof window === "undefined") {
    return
  }

  if (window.__authLoggedOutListener) {
    window.removeEventListener("auth:logged-out", window.__authLoggedOutListener)
  }

  window.__authLoggedOutListener = () => {
    void useAuthStore.getState().clearSession()
  }
  window.addEventListener("auth:logged-out", window.__authLoggedOutListener)
}

bindAuthEvents()

declare global {
  interface Window {
    __authStore?: typeof useAuthStore
    __authApi?: typeof authApi
    __accountStore?: typeof accountStore
    __authLoggedOutListener?: () => void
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
