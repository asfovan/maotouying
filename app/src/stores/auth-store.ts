import { create } from "zustand"
import * as accountStore from "@/lib/account-store"
import * as authApi from "@/lib/api/auth"
import * as userApi from "@/lib/api/user"
import { syncManagedGatewayKeyFromAccount, type AuthKeyRotatedSource } from "@/lib/account-key-sync"
import { ApiError, getErrorMessage } from "@/lib/api-client"
import { saveLlmConfig } from "@/lib/project-store"
import { invalidateWorkflowRunPermits } from "@/lib/workflow-run-permit-registry"
import { useAppStore } from "@/stores/app-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import {
  isAssistantWindow,
  notifySharedAuthChanged,
  requestMainAuthRefresh,
} from "@/lib/shared-auth"
import {
  useVerifiedIsVip,
  useVerifiedVipExpiresAt,
  useWorkflowEntitlementStore,
} from "@/stores/workflow-entitlement-store"
import type { AuthTokens, AuthUser } from "@/lib/account-store"
import type {
  ForgotPasswordRequest,
  ForgotPasswordResponse,
  RegisterRequest,
  TwoFactorChallenge,
} from "@/lib/api/auth"
import type { UserProfile } from "@/lib/api/user"
import { useDocumentDesensitizationStore } from "@/stores/document-desensitization-store"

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
  refreshUser: (options?: { silent?: boolean }) => Promise<AuthUser | null>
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
    workflowEntitlement?: string,
  ) => Promise<boolean>
  clearSession: () => Promise<void>
  reloadSharedSession: () => Promise<void>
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

let refreshUserInflight: { generation: number; promise: Promise<AuthUser | null> } | null = null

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
    invalidateWorkflowRunPermits()
    const generation = get().generation + 1
    set({ generation, status: "authenticating", error: null })

    const [tokens, cachedUser] = await Promise.all([
      accountStore.getAuthTokens(),
      accountStore.getAuthUser(),
    ])

    if (get().generation !== generation) {
      return
    }

    await prepareDocumentDesensitizationAccountChange(tokens ? cachedUser?.id ?? null : null)
    if (get().generation !== generation) {
      return
    }

    if (!tokens) {
      set({ ...INITIAL_AUTH_STATE, generation, status: "unauthenticated" })
      useWorkflowEntitlementStore.setState({
        status: "missing",
        lease: null,
        error: null,
        refreshError: null,
      })
      return
    }

    if (cachedUser) {
      await useWorkflowEntitlementStore.getState().hydrate(cachedUser.id)
    } else {
      useWorkflowEntitlementStore.setState({
        status: "missing",
        lease: null,
        error: null,
      })
    }

    if (get().generation !== generation) {
      return
    }

    set({
      status: "authenticated",
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
      user: cachedUser,
      profile: null,
      error: null,
    })

    if (get().generation !== generation || isAssistantWindow()) {
      return
    }

    // Local credentials and the verified lease are enough to render immediately.
    // The main window performs one non-blocking remote calibration afterwards.
    void get().refreshUser({ silent: true }).then((user) => {
      if (user && get().generation === generation) {
        void get().syncActiveKey()
      }
    })
  },

  refreshUser: async (options) => {
    if (get().status !== "authenticated") {
      return null
    }

    if (isAssistantWindow()) {
      try {
        await requestMainAuthRefresh()
        await get().reloadSharedSession()
        return get().user
      } catch (error) {
        if (!options?.silent) {
          showToast(getErrorMessage(error), "warning")
        }
        return null
      }
    }

    const generation = get().generation
    if (refreshUserInflight?.generation === generation) {
      return refreshUserInflight.promise
    }
    const expectedUserId = get().user?.id ?? null
    const isCurrent = () => (
      get().generation === generation
      && get().status === "authenticated"
      && (expectedUserId === null || get().user?.id === expectedUserId)
    )

    const pending = (async () => {
      try {
        const snapshot = await authApi.me()
        if (!isCurrent() || (expectedUserId !== null && snapshot.user.id !== expectedUserId)) {
          return null
        }
        const committed = await enqueueAuthPersistence(async () => {
          if (!isCurrent()) return false
          await persistUser(snapshot.user)
          await applyRemoteWorkflowEntitlement(snapshot.workflowEntitlement, snapshot.user.id)
          return isCurrent()
        })
        if (!committed || !isCurrent()) {
          return null
        }
        set({ user: snapshot.user, error: null })
        await notifySharedAuthChanged()
        return snapshot.user
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          if (isCurrent()) {
            await get().clearSession()
          }
          return null
        }
        if (isCurrent()) {
          useWorkflowEntitlementStore.getState().markRefreshError(getErrorMessage(error))
        }
        if (isCurrent() && !options?.silent) {
          showToast(getErrorMessage(error), "warning")
        }
        return null
      }
    })().finally(() => {
      if (refreshUserInflight?.promise === pending) {
        refreshUserInflight = null
      }
    })
    refreshUserInflight = { generation, promise: pending }
    return pending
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
    invalidateWorkflowRunPermits()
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
      await prepareDocumentDesensitizationAccountChange(response.user.id)
      if (!(await persistLoginSessionIfCurrent(
        tokens,
        response.user,
        response.workflow_entitlement,
        generation,
      ))) {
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
      await notifySharedAuthChanged()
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
    invalidateWorkflowRunPermits()
    const generation = get().generation + 1
    set({ generation, status: "authenticating", profile: null, error: null })

    try {
      const response = await authApi.register(req)
      const tokens = authApi.tokensFromLoginResponse(response)
      await prepareDocumentDesensitizationAccountChange(response.user.id)
      if (!(await persistLoginSessionIfCurrent(
        tokens,
        response.user,
        response.workflow_entitlement,
        generation,
      ))) {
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
      await notifySharedAuthChanged()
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

  setSession: async (tokens, user, guard, workflowEntitlement) => {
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

    await prepareDocumentDesensitizationAccountChange(tokens ? user?.id ?? null : null)
    if (!isCurrent()) {
      return false
    }

    const committed = await enqueueAuthPersistence(async () => {
      if (!isCurrent()) {
        return false
      }
      await persistSession(tokens, user)
      if (user) {
        await applyRemoteWorkflowEntitlement(workflowEntitlement, user.id)
      }
      if (!isCurrent()) {
        return false
      }
      return true
    })
    if (!committed || !isCurrent()) {
      return false
    }

    if ((get().user?.id ?? null) !== (user?.id ?? null)) {
      invalidateWorkflowRunPermits()
    }
    set({
      status: get().status === "authenticating" ? "authenticating" : "authenticated",
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
      user,
      error: null,
    })
    await notifySharedAuthChanged()
    return true
  },

  clearSession: async () => {
    await prepareDocumentDesensitizationAccountChange(null)
    invalidateWorkflowRunPermits()
    const generation = get().generation + 1
    set({
      ...INITIAL_AUTH_STATE,
      generation,
      status: "unauthenticated",
      loginDialogOpen: false,
    })
    await enqueueAuthPersistence(() => accountStore.clearAccount())
    useWorkflowEntitlementStore.setState({
      status: "missing",
      lease: null,
      error: null,
      refreshError: null,
    })
    if (get().generation === generation) {
      await clearManagedGatewayKeys()
    }
    await notifySharedAuthChanged()
  },

  reloadSharedSession: async () => {
    const previousUserId = get().user?.id ?? null
    const generation = get().generation + 1
    const [tokens, user] = await Promise.all([
      accountStore.getAuthTokens(),
      accountStore.getAuthUser(),
    ])
    await prepareDocumentDesensitizationAccountChange(tokens ? user?.id ?? null : null)
    if (!tokens) {
      invalidateWorkflowRunPermits()
      set({ ...INITIAL_AUTH_STATE, generation, status: "unauthenticated" })
      useWorkflowEntitlementStore.setState({
        status: "missing",
        lease: null,
        error: null,
        refreshError: null,
      })
      return
    }
    if (previousUserId !== (user?.id ?? null)) {
      invalidateWorkflowRunPermits()
    }
    if (user) {
      await useWorkflowEntitlementStore.getState().hydrate(user.id)
    } else {
      useWorkflowEntitlementStore.setState({
        status: "missing",
        lease: null,
        error: null,
        refreshError: null,
      })
    }
    set({
      generation,
      status: "authenticated",
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
      user,
      profile: null,
      error: null,
    })
  },
}))

export const useIsLawyer = () => useAuthStore((state) => state.user?.is_lawyer === true)
export const useIsVip = useVerifiedIsVip
export const useVipExpiresAt = useVerifiedVipExpiresAt
export const useProfile = () => useAuthStore((state) => state.profile)
export const useBalance = () => useAuthStore((state) => state.profile?.balance ?? null)

async function persistSession(tokens: AuthTokens, user: AuthUser | null): Promise<void> {
  await accountStore.setAuthTokens(tokens)
  if (user) {
    await persistUser(user)
  }
}

async function persistLoginSessionIfCurrent(
  tokens: AuthTokens,
  user: AuthUser,
  workflowEntitlement: string | undefined,
  generation: number,
): Promise<boolean> {
  return enqueueAuthPersistence(async () => {
    if (useAuthStore.getState().generation !== generation) {
      return false
    }
    await persistSession(tokens, user)
    await applyRemoteWorkflowEntitlement(workflowEntitlement, user.id, {
      clearWhenMissing: true,
      clearWhenInvalid: true,
    })
    return useAuthStore.getState().generation === generation
  })
}

async function persistUser(user: AuthUser): Promise<void> {
  await accountStore.setAuthUser(user)
}

async function applyRemoteWorkflowEntitlement(
  token: string | undefined,
  userId: number,
  policy: { clearWhenMissing?: boolean; clearWhenInvalid?: boolean } = {},
): Promise<boolean> {
  const store = useWorkflowEntitlementStore.getState()
  if (!token) {
    if (policy.clearWhenMissing) {
      await store.clear()
    } else {
      store.markRefreshError("服务器未返回工作流授权租约")
    }
    return false
  }

  try {
    await store.accept(token, userId)
    return true
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (policy.clearWhenInvalid) {
      await store.clear()
      useWorkflowEntitlementStore.setState({ status: "invalid", error: message })
    } else {
      store.markRefreshError(message)
    }
    return false
  }
}

let authPersistenceQueue = Promise.resolve()

async function prepareDocumentDesensitizationAccountChange(
  nextUserId: number | null,
): Promise<void> {
  const store = useDocumentDesensitizationStore.getState()
  if (store.globalConfigUserId === nextUserId) {
    return
  }
  await store.flushGlobalConfig()
  useDocumentDesensitizationStore.getState().clearForAccountChange()
}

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
