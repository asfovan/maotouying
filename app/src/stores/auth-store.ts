import { create } from "zustand"
import * as accountStore from "@/lib/account-store"
import * as authApi from "@/lib/api/auth"
import * as userApi from "@/lib/api/user"
import { syncManagedGatewayKeyFromAccount, type AuthKeyRotatedSource } from "@/lib/account-key-sync"
import { ApiError, getErrorMessage } from "@/lib/api-client"
import { clearManagedLlmCredentials } from "@/lib/project-store"
import { stopAuthenticationRuntime } from "@/lib/auth-runtime"
import { invalidateWorkflowRunPermits } from "@/lib/workflow-run-permit-registry"
import { useAppStore } from "@/stores/app-store"
import { confirmDiscardDirtyDocuments } from "@/stores/editor-session-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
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
import { retryAccountRefresh } from "@/lib/account-profile-refresh"
import {
  BALANCE_REVALIDATE_INTERVAL_MS,
  getCachedBalanceFreshness,
  isCachedBalance,
  type AccountBalanceState,
  type BalanceFreshness,
} from "@/lib/account-balance"

export type AuthStatus = "idle" | "authenticating" | "authenticated" | "unauthenticated"
export type AuthGateReason =
  | "initial"
  | "logout"
  | "session-expired"
  | "password-changed"
  | "missing-user"
export type ManagedKeySyncStatus = "idle" | "syncing" | "available" | "missing" | "error"

export type AuthKeyRotatedEventDetail = {
  source: AuthKeyRotatedSource
}

export type RefreshProfileOptions = {
  silent?: boolean
  force?: boolean
}

interface AuthState {
  generation: number
  hydrated: boolean
  status: AuthStatus
  accessToken: string | null
  refreshToken: string | null
  expiresAt: number | null
  user: AuthUser | null
  profile: UserProfile | null
  balanceFreshness: BalanceFreshness
  balanceRefreshing: boolean
  balanceError: string | null
  balanceVerifiedAt: number | null
  error: string | null
  gateReason: AuthGateReason
  lockedUser: AuthUser | null
  preserveWorkbench: boolean
  sessionTransitioning: boolean
  managedKeySyncStatus: ManagedKeySyncStatus
  managedKeySyncError: string | null
  hydrate: () => Promise<void>
  recoverCachedSession: () => Promise<void>
  discardCachedSession: () => Promise<void>
  useAnotherAccount: () => Promise<boolean>
  refreshUser: (options?: { silent?: boolean }) => Promise<AuthUser | null>
  refreshProfile: (options?: RefreshProfileOptions) => Promise<UserProfile | null>
  login: (email: string, password: string, turnstileToken?: string) => Promise<void>
  register: (req: RegisterRequest) => Promise<void>
  forgotPassword: (req: ForgotPasswordRequest) => Promise<ForgotPasswordResponse>
  syncActiveKey: () => Promise<void>
  changePassword: (oldPassword: string, newPassword: string) => Promise<void>
  logout: () => Promise<boolean>
  invalidateSession: (reason: Extract<AuthGateReason, "session-expired" | "password-changed">) => Promise<void>
  setSession: (
    tokens: AuthTokens,
    user: AuthUser | null,
    guard?: { generation: number; refreshToken: string },
    workflowEntitlement?: string,
  ) => Promise<boolean>
  clearSession: (options?: {
    reason?: AuthGateReason
    preserveWorkbench?: boolean
  }) => Promise<void>
}

const INITIAL_AUTH_STATE = {
  generation: 0,
  hydrated: false,
  status: "idle" as AuthStatus,
  accessToken: null,
  refreshToken: null,
  expiresAt: null,
  user: null,
  profile: null,
  balanceFreshness: "unknown" as BalanceFreshness,
  balanceRefreshing: false,
  balanceError: null,
  balanceVerifiedAt: null,
  error: null,
  gateReason: "initial" as AuthGateReason,
  lockedUser: null,
  preserveWorkbench: false,
  sessionTransitioning: false,
  managedKeySyncStatus: "idle" as ManagedKeySyncStatus,
  managedKeySyncError: null,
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
let refreshProfileInflight: {
  generation: number
  userId: number | null
  promise: Promise<UserProfile | null>
} | null = null
let lastProfileRefreshAttempt: {
  generation: number
  userId: number | null
  at: number
} | null = null
const BALANCE_REFRESH_THROTTLE_MS = 15_000

export const useAuthStore = create<AuthState>((set, get) => ({
  ...INITIAL_AUTH_STATE,

  hydrate: async () => {
    invalidateWorkflowRunPermits()
    const generation = get().generation + 1
    set({
      generation,
      hydrated: false,
      status: "authenticating",
      error: null,
      gateReason: "initial",
      lockedUser: null,
      preserveWorkbench: false,
      sessionTransitioning: false,
      managedKeySyncStatus: "idle",
      managedKeySyncError: null,
    })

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
      set({
        ...INITIAL_AUTH_STATE,
        generation,
        hydrated: true,
        status: "unauthenticated",
      })
      useWorkflowEntitlementStore.setState({
        status: "missing",
        lease: null,
        error: null,
        refreshError: null,
      })
      return
    }

    if (!cachedUser) {
      set({
        ...INITIAL_AUTH_STATE,
        generation,
        hydrated: true,
        status: "unauthenticated",
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt,
        gateReason: "missing-user",
        error: "本机缓存的登录凭据缺少账号信息，请联网恢复或重新登录。",
      })
      useWorkflowEntitlementStore.setState({
        status: "missing",
        lease: null,
        error: null,
        refreshError: null,
      })
      return
    }

    await useWorkflowEntitlementStore.getState().hydrate(cachedUser.id)

    if (get().generation !== generation) {
      return
    }

    set({
      hydrated: true,
      status: "authenticated",
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
      user: cachedUser,
      profile: null,
      balanceFreshness: getCachedBalanceFreshness(cachedUser?.balance),
      balanceRefreshing: false,
      balanceError: null,
      balanceVerifiedAt: isCachedBalance(cachedUser?.balanceVerifiedAt)
        ? cachedUser.balanceVerifiedAt
        : null,
      error: null,
      gateReason: "initial",
      lockedUser: null,
      preserveWorkbench: false,
      managedKeySyncStatus: "syncing",
      managedKeySyncError: null,
    })

    if (get().generation !== generation) {
      return
    }

    // Local credentials and the verified lease are enough to render immediately.
    // The main window performs one non-blocking remote calibration afterwards.
    void get().refreshUser({ silent: true })
  },

  recoverCachedSession: async () => {
    const current = get()
    if (!current.refreshToken || !current.accessToken) {
      await get().discardCachedSession()
      return
    }

    const generation = current.generation
    set({ status: "authenticating", error: null })
    try {
      const snapshot = await retryAccountRefresh(() => authApi.me())
      if (get().generation !== generation) return
      const balanceVerifiedAt = isCachedBalance(snapshot.user.balance) ? Date.now() : null
      const user = mergeRemoteUser(snapshot.user, null, balanceVerifiedAt)
      await prepareDocumentDesensitizationAccountChange(user.id)
      const committed = await enqueueAuthPersistence(async () => {
        if (get().generation !== generation) return false
        await persistUser(user)
        await applyRemoteWorkflowEntitlement(snapshot.workflowEntitlement, user.id)
        return get().generation === generation
      })
      if (!committed) return
      set({
        hydrated: true,
        status: "authenticated",
        user,
        profile: null,
        ...createInitialBalancePatch(user, true),
        error: null,
        gateReason: "initial",
        lockedUser: null,
        preserveWorkbench: false,
        managedKeySyncStatus: "syncing",
        managedKeySyncError: null,
      })
    } catch (error) {
      if (get().generation !== generation) return
      set({
        hydrated: true,
        status: "unauthenticated",
        gateReason: "missing-user",
        error: getErrorMessage(error),
      })
      throw error
    }
  },

  discardCachedSession: async () => {
    await get().clearSession({ reason: "initial", preserveWorkbench: false })
  },

  useAnotherAccount: async () => {
    if (!confirmDiscardDirtyDocuments()) {
      return false
    }
    const previousUserId = get().lockedUser?.id ?? get().user?.id ?? null
    const generation = get().generation + 1
    set({ generation, sessionTransitioning: true })
    try {
      if (previousUserId !== null) {
        await tryClearManagedGatewayKeys(previousUserId)
      }
      await enqueueAuthPersistence(() => accountStore.clearAccount())
      const { discardWorkbenchForAccountSwitch } = await import("@/lib/workbench-account-switch")
      discardWorkbenchForAccountSwitch()
      set({
        user: null,
        profile: null,
        lockedUser: null,
        preserveWorkbench: false,
        gateReason: "initial",
        error: null,
        managedKeySyncStatus: "idle",
        managedKeySyncError: null,
      })
      return true
    } finally {
      if (get().generation === generation) {
        set({ sessionTransitioning: false })
      }
    }
  },

  refreshUser: async (options) => {
    if (get().status !== "authenticated") {
      return null
    }

    const generation = get().generation
    if (refreshUserInflight?.generation === generation) {
      return refreshUserInflight.promise
    }
    const expectedUserId = get().user?.id ?? null
    const startingBalanceVerifiedAt = get().balanceVerifiedAt
    const isCurrent = () => (
      get().generation === generation
      && get().status === "authenticated"
      && (expectedUserId === null || get().user?.id === expectedUserId)
    )

    const pending = (async () => {
      try {
        const snapshot = await retryAccountRefresh(() => authApi.me())
        if (!isCurrent() || (expectedUserId !== null && snapshot.user.id !== expectedUserId)) {
          return null
        }
        const balanceVerifiedAt = isCachedBalance(snapshot.user.balance) ? Date.now() : null
        const nextUser = mergeRemoteUser(snapshot.user, get().user, balanceVerifiedAt)
        const committed = await enqueueAuthPersistence(async () => {
          if (!isCurrent()) return false
          await persistUser(nextUser)
          await applyRemoteWorkflowEntitlement(snapshot.workflowEntitlement, nextUser.id)
          return isCurrent()
        })
        if (!committed || !isCurrent()) {
          return null
        }
        set({
          user: nextUser,
          error: null,
          ...(balanceVerifiedAt === null
            ? {}
            : createFreshBalancePatch(nextUser.balance, balanceVerifiedAt, get().profile)),
        })
        return nextUser
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          if (isCurrent()) {
            await get().invalidateSession("session-expired")
          }
          return null
        }
        if (isCurrent()) {
          useWorkflowEntitlementStore.getState().markRefreshError(getErrorMessage(error))
          if (get().balanceVerifiedAt === startingBalanceVerifiedAt) {
            set(createFailedBalancePatch(get(), error))
          }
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

  refreshProfile: async (options) => {
    const current = get()
    if (current.status !== "authenticated") {
      return null
    }

    const generation = current.generation
    const expectedUserId = current.user?.id ?? null
    if (
      refreshProfileInflight?.generation === generation
      && refreshProfileInflight.userId === expectedUserId
    ) {
      const cachedResult = await refreshProfileInflight.promise
      const balanceError = get().balanceError
      if (!options?.silent && balanceError) {
        showToast(balanceError, "warning")
      }
      return cachedResult
    }

    const now = Date.now()
    if (options?.silent && !options.force) {
      if (
        current.balanceFreshness === "fresh"
        && current.balanceVerifiedAt !== null
        && now - current.balanceVerifiedAt < BALANCE_REVALIDATE_INTERVAL_MS
      ) {
        return current.profile
      }
      if (
        lastProfileRefreshAttempt?.generation === generation
        && lastProfileRefreshAttempt.userId === expectedUserId
        && now - lastProfileRefreshAttempt.at < BALANCE_REFRESH_THROTTLE_MS
      ) {
        return current.profile
      }
    }

    const isCurrent = () => (
      get().generation === generation
      && get().status === "authenticated"
      && (expectedUserId === null || get().user?.id === expectedUserId)
    )
    const startingBalanceVerifiedAt = current.balanceVerifiedAt
    lastProfileRefreshAttempt = { generation, userId: expectedUserId, at: now }
    set({ balanceRefreshing: true, balanceError: null })

    const pending = (async () => {
      try {
        const profile = await retryAccountRefresh(async () => {
          const result = await userApi.getProfile()
          if (!isCachedBalance(result.balance)) {
            throw new ApiError({
              status: 500,
              code: "INVALID_PROFILE_RESPONSE",
              message: "账户资料返回的余额异常",
            })
          }
          return result
        })
        if (!isCurrent() || (expectedUserId !== null && profile.id !== expectedUserId)) {
          return get().profile
        }

        const balanceVerifiedAt = Date.now()
        const nextUser = get().user
          ? cacheBalanceOnUser(get().user as AuthUser, profile.balance, balanceVerifiedAt)
          : null
        const committed = await enqueueAuthPersistence(async () => {
          if (!isCurrent()) return false
          if (nextUser) {
            await persistUser(nextUser)
          }
          return isCurrent()
        })
        if (!committed || !isCurrent()) {
          return get().profile
        }

        set({
          profile,
          user: nextUser ?? get().user,
          balanceFreshness: "fresh",
          balanceRefreshing: false,
          balanceError: null,
          balanceVerifiedAt,
          error: null,
        })
        return profile
      } catch (error) {
        if (isCurrent() && get().balanceVerifiedAt === startingBalanceVerifiedAt) {
          set(createFailedBalancePatch(get(), error))
        }
        if (isCurrent() && !options?.silent) {
          showToast(getErrorMessage(error), "warning")
        }
        return get().profile
      }
    })().finally(() => {
      if (refreshProfileInflight?.promise === pending) {
        refreshProfileInflight = null
      }
      if (isCurrent()) {
        set({ balanceRefreshing: false })
      }
    })
    refreshProfileInflight = { generation, userId: expectedUserId, promise: pending }
    return pending
  },

  login: async (email, password, turnstileToken) => {
    invalidateWorkflowRunPermits()
    const lockedUser = get().lockedUser
    const generation = get().generation + 1
    set({
      generation,
      status: "authenticating",
      profile: null,
      balanceFreshness: "unknown",
      balanceRefreshing: false,
      balanceError: null,
      balanceVerifiedAt: null,
      error: null,
    })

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
      const user = mergeRemoteUser(response.user, null, Date.now())
      if (lockedUser && user.id !== lockedUser.id) {
        throw new ApiError({
          status: 409,
          code: "ACCOUNT_SWITCH_CONFIRMATION_REQUIRED",
          message: "当前工作台属于原账号，请先选择“使用其他账号”并确认放弃未保存内容。",
        })
      }
      await prepareDocumentDesensitizationAccountChange(user.id)
      if (!(await persistLoginSessionIfCurrent(
        tokens,
        user,
        response.workflow_entitlement,
        generation,
      ))) {
        return
      }
      set({
        hydrated: true,
        status: "authenticated",
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt,
        user,
        profile: null,
        ...createInitialBalancePatch(user, true),
        error: null,
        gateReason: "initial",
        lockedUser: null,
        preserveWorkbench: false,
        managedKeySyncStatus: "syncing",
        managedKeySyncError: null,
      })
    } catch (error) {
      if (import.meta.env.DEV) {
        console.error("Login failed:", error)
      }
      if (get().generation === generation) {
        set({
          hydrated: true,
          status: "unauthenticated",
          error: getErrorMessage(error),
          lockedUser,
          preserveWorkbench: Boolean(lockedUser),
        })
      }
      throw error
    }
  },

  register: async (req) => {
    invalidateWorkflowRunPermits()
    const generation = get().generation + 1
    set({
      generation,
      status: "authenticating",
      profile: null,
      balanceFreshness: "unknown",
      balanceRefreshing: false,
      balanceError: null,
      balanceVerifiedAt: null,
      error: null,
    })

    try {
      const response = await authApi.register(req)
      const tokens = authApi.tokensFromLoginResponse(response)
      const user = mergeRemoteUser(response.user, null, Date.now())
      await prepareDocumentDesensitizationAccountChange(user.id)
      if (!(await persistLoginSessionIfCurrent(
        tokens,
        user,
        response.workflow_entitlement,
        generation,
      ))) {
        return
      }
      set({
        hydrated: true,
        status: "authenticated",
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt,
        user,
        profile: null,
        ...createInitialBalancePatch(user, true),
        error: null,
        gateReason: "initial",
        lockedUser: null,
        preserveWorkbench: false,
        managedKeySyncStatus: "syncing",
        managedKeySyncError: null,
      })
    } catch (error) {
      if (import.meta.env.DEV) {
        console.error("Register failed:", error)
      }
      if (get().generation === generation) {
        set({
          hydrated: true,
          status: "unauthenticated",
          error: getErrorMessage(error),
        })
      }
      throw error
    }
  },

  forgotPassword: async (req) => authApi.forgotPassword(req),

  syncActiveKey: async () => {
    const current = get()
    const userId = current.user?.id
    if (current.status !== "authenticated" || !userId) {
      return
    }
    const generation = current.generation
    set({ managedKeySyncStatus: "syncing", managedKeySyncError: null })
    try {
      const synced = await syncManagedGatewayKeyFromAccount(userId, {
        isCurrent: () => get().generation === generation && get().user?.id === userId,
      })
      if (get().generation !== generation || get().user?.id !== userId) return
      if (!synced) {
        await clearManagedGatewayKeys(userId)
      }
      if (get().generation !== generation || get().user?.id !== userId) return
      set({
        managedKeySyncStatus: synced ? "available" : "missing",
        managedKeySyncError: null,
      })
    } catch (error) {
      if (get().generation !== generation || get().user?.id !== userId) return
      set({
        managedKeySyncStatus: "error",
        managedKeySyncError: getErrorMessage(error),
      })
      if (!(error instanceof ApiError && error.status === 401)) {
        showErrorToast(error, { operation: "同步 API Key" })
      }
    }
  },

  changePassword: async (oldPassword, newPassword) => {
    await userApi.changePassword({
      old_password: oldPassword,
      new_password: newPassword,
    })
    showToast("密码已修改,请重新登录", "success")
    await get().invalidateSession("password-changed")
  },

  logout: async () => {
    if (!confirmDiscardDirtyDocuments()) {
      return false
    }
    const refreshToken = get().refreshToken
    await get().clearSession({ reason: "logout", preserveWorkbench: false })
    try {
      await authApi.logout(refreshToken ?? undefined)
    } catch {
      // Local logout must complete even if the server cannot be reached.
    }
    return true
  },

  invalidateSession: async (reason) => {
    await get().clearSession({ reason, preserveWorkbench: true })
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

    const previousUser = get().user
    const accountChanged = (previousUser?.id ?? null) !== (user?.id ?? null)
    const remoteBalanceVerifiedAt = isCachedBalance(user?.balance) ? Date.now() : null
    const nextUser = user ? mergeRemoteUser(user, previousUser, remoteBalanceVerifiedAt) : null

    await prepareDocumentDesensitizationAccountChange(tokens ? nextUser?.id ?? null : null)
    if (!isCurrent()) {
      return false
    }

    const committed = await enqueueAuthPersistence(async () => {
      if (!isCurrent()) {
        return false
      }
      await persistSession(tokens, nextUser)
      if (nextUser) {
        await applyRemoteWorkflowEntitlement(workflowEntitlement, nextUser.id)
      }
      if (!isCurrent()) {
        return false
      }
      return true
    })
    if (!committed || !isCurrent()) {
      return false
    }

    if (accountChanged) {
      invalidateWorkflowRunPermits()
    }
    set({
      hydrated: true,
      status: get().status === "authenticating" ? "authenticating" : "authenticated",
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
      user: nextUser,
      ...(remoteBalanceVerifiedAt !== null
        ? createFreshBalancePatch(nextUser?.balance, remoteBalanceVerifiedAt, get().profile)
        : accountChanged ? createInitialBalancePatch(nextUser, false) : {}),
      error: null,
    })
    return true
  },

  clearSession: async (options) => {
    const reason = options?.reason ?? "logout"
    const preserveWorkbench = options?.preserveWorkbench ?? false
    const currentUser = get().user ?? get().lockedUser
    stopAuthenticationRuntime()
    invalidateWorkflowRunPermits()
    const generation = get().generation + 1
    set({
      ...INITIAL_AUTH_STATE,
      generation,
      hydrated: true,
      status: "unauthenticated",
      gateReason: reason,
      user: preserveWorkbench ? currentUser : null,
      lockedUser: preserveWorkbench ? currentUser : null,
      preserveWorkbench,
      sessionTransitioning: true,
      error: authGateReasonMessage(reason),
    })
    try {
      if (!preserveWorkbench) {
        await prepareDocumentDesensitizationAccountChange(null)
      }
      await enqueueAuthPersistence(() => (
        preserveWorkbench
          ? accountStore.clearAuthTokens()
          : accountStore.clearAccount()
      ))
      if (!preserveWorkbench && get().generation === generation) {
        const { discardWorkbenchForAccountSwitch } = await import("@/lib/workbench-account-switch")
        if (get().generation === generation) {
          discardWorkbenchForAccountSwitch()
        }
      }
      useWorkflowEntitlementStore.setState({
        status: "missing",
        lease: null,
        error: null,
        refreshError: null,
      })
      if (
        get().generation === generation
        && currentUser
        && (reason === "logout" || reason === "password-changed")
      ) {
        await tryClearManagedGatewayKeys(currentUser.id)
      }
    } finally {
      if (get().generation === generation) {
        set({ sessionTransitioning: false })
      }
    }
  },
}))

export const useIsLawyer = () => useAuthStore((state) => state.user?.is_lawyer === true)
export const useIsVip = useVerifiedIsVip
export const useVipExpiresAt = useVerifiedVipExpiresAt
export const useProfile = () => useAuthStore((state) => state.profile)
export const useBalance = () => useAuthStore((state) => getBalanceFromState(state))
export function useBalanceState(): AccountBalanceState {
  const balance = useAuthStore((state) => getBalanceFromState(state))
  const freshness = useAuthStore((state) => state.balanceFreshness)
  const refreshing = useAuthStore((state) => state.balanceRefreshing)
  const error = useAuthStore((state) => state.balanceError)
  const verifiedAt = useAuthStore((state) => state.balanceVerifiedAt)
  return { balance, freshness, refreshing, error, verifiedAt }
}

export function getAccountBalanceState(): AccountBalanceState {
  const state = useAuthStore.getState()
  return {
    balance: getBalanceFromState(state),
    freshness: state.balanceFreshness,
    refreshing: state.balanceRefreshing,
    error: state.balanceError,
    verifiedAt: state.balanceVerifiedAt,
  }
}

function getBalanceFromState(state: Pick<AuthState, "profile" | "user">): number | null {
  if (isCachedBalance(state.profile?.balance)) {
    return state.profile.balance
  }
  return isCachedBalance(state.user?.balance) ? state.user.balance : null
}

function mergeRemoteUser(
  incoming: AuthUser,
  cached: AuthUser | null,
  verifiedAt: number | null,
): AuthUser {
  if (isCachedBalance(incoming.balance)) {
    return {
      ...incoming,
      balanceVerifiedAt: verifiedAt ?? incoming.balanceVerifiedAt ?? Date.now(),
    }
  }

  if (cached?.id === incoming.id && isCachedBalance(cached.balance)) {
    return {
      ...incoming,
      balance: cached.balance,
      ...(isCachedBalance(cached.balanceVerifiedAt)
        ? { balanceVerifiedAt: cached.balanceVerifiedAt }
        : {}),
    }
  }

  return incoming
}

function cacheBalanceOnUser(user: AuthUser, balance: number, verifiedAt: number): AuthUser {
  return {
    ...user,
    balance,
    balanceVerifiedAt: verifiedAt,
  }
}

function createFreshBalancePatch(
  balance: number | undefined,
  verifiedAt: number,
  profile: UserProfile | null,
): Pick<
  AuthState,
  "profile" | "balanceFreshness" | "balanceRefreshing" | "balanceError" | "balanceVerifiedAt"
> {
  if (!isCachedBalance(balance)) {
    return {
      profile,
      balanceFreshness: "unknown",
      balanceRefreshing: false,
      balanceError: null,
      balanceVerifiedAt: null,
    }
  }

  return {
    profile: profile ? { ...profile, balance } : null,
    balanceFreshness: "fresh",
    balanceRefreshing: false,
    balanceError: null,
    balanceVerifiedAt: verifiedAt,
  }
}

function createInitialBalancePatch(
  user: AuthUser | null,
  remoteVerified: boolean,
): Pick<AuthState, "balanceFreshness" | "balanceRefreshing" | "balanceError" | "balanceVerifiedAt"> {
  if (!isCachedBalance(user?.balance)) {
    return {
      balanceFreshness: "unknown",
      balanceRefreshing: false,
      balanceError: null,
      balanceVerifiedAt: null,
    }
  }

  return {
    balanceFreshness: remoteVerified ? "fresh" : "stale",
    balanceRefreshing: false,
    balanceError: null,
    balanceVerifiedAt: remoteVerified ? user.balanceVerifiedAt ?? Date.now() : null,
  }
}

function createFailedBalancePatch(
  state: AuthState,
  error: unknown,
): Pick<AuthState, "balanceFreshness" | "balanceRefreshing" | "balanceError"> {
  return {
    balanceFreshness: getBalanceFromState(state) === null ? "unknown" : "stale",
    balanceRefreshing: false,
    balanceError: getErrorMessage(error),
  }
}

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

function authGateReasonMessage(reason: AuthGateReason): string | null {
  switch (reason) {
    case "logout":
      return "已安全退出登录。"
    case "session-expired":
      return "登录状态已失效，请重新登录后重试。"
    case "password-changed":
      return "密码已修改，请使用新密码重新登录。"
    case "missing-user":
      return "本机缓存的登录凭据缺少账号信息，请联网恢复或重新登录。"
    case "initial":
      return null
  }
}

async function clearManagedGatewayKeys(userId: number): Promise<void> {
  const current = useAppStore.getState().llmConfig
  useAppStore.getState().setLlmConfig({
    ...current,
    apiKeys: {
      ...current.apiKeys,
      openai: "",
      anthropic: "",
    },
  })
  await clearManagedLlmCredentials(userId)
}

async function tryClearManagedGatewayKeys(userId: number): Promise<void> {
  try {
    await clearManagedGatewayKeys(userId)
  } catch (error) {
    if (import.meta.env.DEV) {
      console.error("Failed to clear managed gateway keys:", error)
    }
  }
}

declare global {
  interface Window {
    __authStore?: typeof useAuthStore
    __authApi?: typeof authApi
    __accountStore?: typeof accountStore
  }

  interface WindowEventMap {
    "auth:key-rotated": CustomEvent<AuthKeyRotatedEventDetail>
  }
}

if (import.meta.env.DEV && typeof window !== "undefined") {
  window.__authStore = useAuthStore
  window.__authApi = authApi
  window.__accountStore = accountStore
}
