import { create } from "zustand"
import * as accountStore from "@/lib/account-store"
import * as authApi from "@/lib/api/auth"
import { ApiError, getErrorMessage } from "@/lib/api-client"
import type { AuthTokens, AuthUser } from "@/lib/account-store"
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
      status: "authenticated",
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
      await get().setSession(activeTokens, user)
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

      await get().setSession(authApi.tokensFromLoginResponse(response), response.user)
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
      await get().setSession(authApi.tokensFromLoginResponse(response), response.user)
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
    await accountStore.setAuthTokens(tokens)
    if (user) {
      await accountStore.setAuthUser(user)
    }

    set({
      status: "authenticated",
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
      user,
      error: null,
    })
  },

  clearSession: async () => {
    await accountStore.clearAccount()
    set({ ...INITIAL_AUTH_STATE, status: "unauthenticated" })
  },
}))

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
