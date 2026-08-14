import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  getAuthTokens: vi.fn(),
  getAuthUser: vi.fn(),
  setAuthTokens: vi.fn(),
  setAuthUser: vi.fn(),
  clearAuthTokens: vi.fn(),
  clearAccount: vi.fn(),
  me: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  getProfile: vi.fn(),
  syncManagedGatewayKeyFromAccount: vi.fn(),
  clearManagedLlmCredentials: vi.fn(),
  setLlmConfig: vi.fn(),
  hydrateEntitlement: vi.fn(),
  acceptEntitlement: vi.fn(),
  clearEntitlement: vi.fn(),
  markRefreshError: vi.fn(),
  invalidateWorkflowRunPermits: vi.fn(),
  discardWorkbenchForAccountSwitch: vi.fn(),
}))

const entitlementState = {
  status: "missing",
  lease: null,
  error: null,
  refreshError: null,
  hydrate: mocks.hydrateEntitlement,
  accept: mocks.acceptEntitlement,
  clear: mocks.clearEntitlement,
  markRefreshError: mocks.markRefreshError,
  refreshClock: vi.fn(),
}

vi.mock("@/stores/workflow-entitlement-store", () => ({
  useWorkflowEntitlementStore: Object.assign(
    (selector: (state: typeof entitlementState) => unknown) => selector(entitlementState),
    {
      getState: () => entitlementState,
      setState: (patch: Partial<typeof entitlementState>) => Object.assign(entitlementState, patch),
      subscribe: vi.fn(() => vi.fn()),
    },
  ),
  useVerifiedIsVip: () => false,
  useVerifiedVipExpiresAt: () => null,
}))

vi.mock("@/lib/account-store", () => ({
  getAuthTokens: mocks.getAuthTokens,
  getAuthUser: mocks.getAuthUser,
  setAuthTokens: mocks.setAuthTokens,
  setAuthUser: mocks.setAuthUser,
  clearAuthTokens: mocks.clearAuthTokens,
  clearAccount: mocks.clearAccount,
}))

vi.mock("@/lib/api/auth", () => ({
  me: mocks.me,
  login: mocks.login,
  register: mocks.register,
  logout: mocks.logout,
  forgotPassword: vi.fn(),
  isTwoFactorChallenge: () => false,
  tokensFromLoginResponse: (response: unknown) => response,
}))

vi.mock("@/lib/api/user", () => ({
  getProfile: mocks.getProfile,
  changePassword: vi.fn(),
}))

vi.mock("@/lib/account-key-sync", () => ({
  syncManagedGatewayKeyFromAccount: mocks.syncManagedGatewayKeyFromAccount,
}))

vi.mock("@/lib/project-store", () => ({
  clearManagedLlmCredentials: mocks.clearManagedLlmCredentials,
}))

vi.mock("@/lib/workflow-run-permit-registry", () => ({
  invalidateWorkflowRunPermits: mocks.invalidateWorkflowRunPermits,
}))

vi.mock("@/lib/workbench-account-switch", () => ({
  discardWorkbenchForAccountSwitch: mocks.discardWorkbenchForAccountSwitch,
}))

vi.mock("@/stores/app-store", () => ({
  useAppStore: {
    getState: () => ({
      llmConfig: {
        apiKeys: {
          openai: "managed",
          anthropic: "managed",
          glm: "user-glm",
          minimax: "user-minimax",
          deepseek: "user-deepseek",
        },
      },
      setLlmConfig: mocks.setLlmConfig,
    }),
  },
}))

vi.mock("@/stores/toast-store", () => ({
  showErrorToast: vi.fn(),
  showToast: vi.fn(),
}))

vi.mock("@/lib/api-client", () => {
  class ApiError extends Error {
    status: number
    code: string

    constructor(input: number | { status: number; code: string; message: string } = 500, code = "TEST") {
      const status = typeof input === "number" ? input : input.status
      const nextCode = typeof input === "number" ? code : input.code
      super(typeof input === "number" ? nextCode : input.message)
      this.status = status
      this.code = nextCode
    }
  }
  return {
    ApiError,
    getErrorMessage: (error: unknown) => error instanceof Error ? error.message : String(error),
  }
})

describe("auth store persistence races", () => {
  beforeEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
    vi.resetModules()
    entitlementState.refreshError = null
    mocks.clearAccount.mockResolvedValue(undefined)
    mocks.clearAuthTokens.mockResolvedValue(undefined)
    mocks.setAuthUser.mockResolvedValue(undefined)
    mocks.clearManagedLlmCredentials.mockResolvedValue(undefined)
    mocks.syncManagedGatewayKeyFromAccount.mockResolvedValue(true)
    mocks.hydrateEntitlement.mockResolvedValue(null)
    mocks.acceptEntitlement.mockResolvedValue(null)
    mocks.clearEntitlement.mockImplementation(async () => {
      entitlementState.status = "missing"
      entitlementState.lease = null
    })
    mocks.getProfile.mockReset()
  })

  it("does not let stale hydration clear a newer logout persistence operation", async () => {
    const tokens = {
      accessToken: "access",
      refreshToken: "refresh",
      expiresAt: Date.now() + 60_000,
    }
    const user = {
      id: 1,
      email: "user@example.com",
      username: "user",
    }
    mocks.getAuthTokens.mockResolvedValue(tokens)
    mocks.getAuthUser.mockResolvedValue(user)
    let releaseMe: (() => void) | undefined
    const meStarted = new Promise<void>((resolve) => {
      mocks.me.mockImplementationOnce(async () => {
        resolve()
        await new Promise<void>((release) => {
          releaseMe = release
        })
        return { user, workflowEntitlement: "lease" }
      })
    })

    const { useAuthStore } = await import("@/stores/auth-store")
    await useAuthStore.getState().hydrate()
    await meStarted

    const logoutPersistence = useAuthStore.getState().clearSession()
    releaseMe?.()

    await logoutPersistence
    await vi.waitFor(() => expect(mocks.me).toHaveBeenCalledTimes(1))

    expect(mocks.clearAccount).toHaveBeenCalledTimes(1)
    expect(mocks.setAuthUser).not.toHaveBeenCalled()
    expect(useAuthStore.getState().status).toBe("unauthenticated")
  })

  it("keeps a complete cached session authenticated when remote calibration is offline", async () => {
    const tokens = {
      accessToken: "cached-access",
      refreshToken: "cached-refresh",
      expiresAt: Date.now() + 60_000,
    }
    const user = { id: 9, email: "offline@example.com", username: "offline" }
    mocks.getAuthTokens.mockResolvedValue(tokens)
    mocks.getAuthUser.mockResolvedValue(user)
    mocks.me.mockRejectedValueOnce(new Error("offline"))

    const { useAuthStore } = await import("@/stores/auth-store")
    await useAuthStore.getState().hydrate()

    expect(useAuthStore.getState()).toMatchObject({
      hydrated: true,
      status: "authenticated",
      accessToken: "cached-access",
      refreshToken: "cached-refresh",
      user: { id: 9 },
    })
    await vi.waitFor(() => expect(mocks.me).toHaveBeenCalledTimes(1))
    expect(useAuthStore.getState().status).toBe("authenticated")
  })

  it("blocks workbench entry when cached tokens have no user identity", async () => {
    mocks.getAuthTokens.mockResolvedValue({
      accessToken: "orphan-access",
      refreshToken: "orphan-refresh",
      expiresAt: Date.now() + 60_000,
    })
    mocks.getAuthUser.mockResolvedValue(null)

    const { useAuthStore } = await import("@/stores/auth-store")
    await useAuthStore.getState().hydrate()

    expect(useAuthStore.getState()).toMatchObject({
      hydrated: true,
      status: "unauthenticated",
      gateReason: "missing-user",
      accessToken: "orphan-access",
      refreshToken: "orphan-refresh",
      user: null,
    })
    expect(mocks.me).not.toHaveBeenCalled()
  })

  it("does not let stale session clearing erase API keys from a newer login", async () => {
    let releaseAccountClear: (() => void) | undefined
    const accountClearStarted = new Promise<void>((resolve) => {
      mocks.clearAccount.mockImplementationOnce(async () => {
        resolve()
        await new Promise<void>((release) => {
          releaseAccountClear = release
        })
      })
    })

    const { useAuthStore } = await import("@/stores/auth-store")
    useAuthStore.setState({ generation: 5, status: "authenticated" })
    const clearing = useAuthStore.getState().clearSession()
    await accountClearStarted

    useAuthStore.setState({ generation: 7, status: "authenticated" })
    releaseAccountClear?.()
    await clearing

    expect(mocks.setLlmConfig).not.toHaveBeenCalled()
    expect(mocks.clearManagedLlmCredentials).not.toHaveBeenCalled()
  })

  it("discards in-memory user OCR and LLM credentials on full logout only", async () => {
    const { useAuthStore } = await import("@/stores/auth-store")
    useAuthStore.setState({
      generation: 3,
      status: "authenticated",
      user: { id: 7, email: "user@example.com", username: "user" },
    })

    await useAuthStore.getState().clearSession({ preserveWorkbench: false })

    expect(mocks.discardWorkbenchForAccountSwitch).toHaveBeenCalledTimes(1)
    expect(mocks.clearAccount).toHaveBeenCalledTimes(1)

    vi.clearAllMocks()
    mocks.clearAuthTokens.mockResolvedValue(undefined)
    useAuthStore.setState({ generation: 5, status: "authenticated" })
    await useAuthStore.getState().clearSession({ preserveWorkbench: true })

    expect(mocks.discardWorkbenchForAccountSwitch).not.toHaveBeenCalled()
    expect(mocks.clearAuthTokens).toHaveBeenCalledTimes(1)
  })

  it("clears stale managed keys when the account confirms no active key", async () => {
    mocks.syncManagedGatewayKeyFromAccount.mockResolvedValueOnce(false)
    const { useAuthStore } = await import("@/stores/auth-store")
    useAuthStore.setState({
      generation: 8,
      status: "authenticated",
      user: { id: 7, email: "user@example.com", username: "user" },
      managedKeySyncStatus: "syncing",
      managedKeySyncError: null,
    })

    await useAuthStore.getState().syncActiveKey()

    expect(mocks.clearManagedLlmCredentials).toHaveBeenCalledWith(7)
    expect(mocks.setLlmConfig).toHaveBeenCalledWith({
      apiKeys: {
        openai: "",
        anthropic: "",
        glm: "user-glm",
        minimax: "user-minimax",
        deepseek: "user-deepseek",
      },
    })
    expect(useAuthStore.getState()).toMatchObject({
      managedKeySyncStatus: "missing",
      managedKeySyncError: null,
    })
  })

  it("does not delete a still-valid local lease when a remote lease fails verification", async () => {
    const user = {
      id: 1,
      email: "user@example.com",
      username: "user",
    }
    mocks.me.mockResolvedValue({ user, workflowEntitlement: "bad-lease" })
    mocks.acceptEntitlement.mockRejectedValueOnce(new Error("signature invalid"))

    const { useAuthStore } = await import("@/stores/auth-store")
    useAuthStore.setState({
      generation: 3,
      status: "authenticated",
      user,
      accessToken: "access",
      refreshToken: "refresh",
      expiresAt: Date.now() + 60_000,
    })

    await expect(useAuthStore.getState().refreshUser({ silent: true })).resolves.toEqual(user)
    expect(mocks.acceptEntitlement).toHaveBeenCalledWith("bad-lease", 1)
    expect(mocks.clearEntitlement).not.toHaveBeenCalled()
    expect(mocks.markRefreshError).toHaveBeenCalledWith("signature invalid")
  })

  it("keeps the local lease and records an error when calibration omits a lease", async () => {
    const user = {
      id: 1,
      email: "user@example.com",
      username: "user",
    }
    mocks.me.mockResolvedValue({ user })

    const { useAuthStore } = await import("@/stores/auth-store")
    useAuthStore.setState({
      generation: 3,
      status: "authenticated",
      user,
      accessToken: "access",
      refreshToken: "refresh",
      expiresAt: Date.now() + 60_000,
    })

    await expect(useAuthStore.getState().refreshUser({ silent: true })).resolves.toEqual(user)
    expect(mocks.clearEntitlement).not.toHaveBeenCalled()
    expect(mocks.markRefreshError).toHaveBeenCalledWith("服务器未返回工作流授权租约")
  })

  it("does not let a stale 401 response log out a newer session", async () => {
    let rejectRequest: ((error: unknown) => void) | undefined
    const requestStarted = new Promise<void>((resolve) => {
      mocks.me.mockImplementationOnce(() => {
        resolve()
        return new Promise((_resolve, reject) => {
          rejectRequest = reject
        })
      })
    })

    const { useAuthStore } = await import("@/stores/auth-store")
    const { ApiError } = await import("@/lib/api-client")
    useAuthStore.setState({
      generation: 1,
      status: "authenticated",
      user: { id: 1, email: "old@example.com", username: "old" },
      accessToken: "old-access",
      refreshToken: "old-refresh",
      expiresAt: Date.now() + 60_000,
    })
    const staleRefresh = useAuthStore.getState().refreshUser({ silent: true })
    await requestStarted

    useAuthStore.setState({
      generation: 2,
      status: "authenticated",
      user: { id: 2, email: "new@example.com", username: "new" },
      accessToken: "new-access",
      refreshToken: "new-refresh",
      expiresAt: Date.now() + 60_000,
    })
    rejectRequest?.(new ApiError({
      status: 401,
      code: "TOKEN_EXPIRED",
      message: "expired",
    }))

    await expect(staleRefresh).resolves.toBeNull()
    expect(mocks.clearAccount).not.toHaveBeenCalled()
    expect(useAuthStore.getState()).toMatchObject({
      generation: 2,
      status: "authenticated",
      accessToken: "new-access",
      user: { id: 2 },
    })
  })

  it("invalidates run permits only when a session switch is committed", async () => {
    const oldUser = { id: 1, email: "old@example.com", username: "old" }
    const newUser = { id: 2, email: "new@example.com", username: "new" }
    const tokens = {
      accessToken: "new-access",
      refreshToken: "new-refresh",
      expiresAt: Date.now() + 60_000,
    }

    const { useAuthStore } = await import("@/stores/auth-store")
    useAuthStore.setState({
      generation: 3,
      status: "authenticated",
      user: oldUser,
      accessToken: "old-access",
      refreshToken: "old-refresh",
      expiresAt: Date.now() + 60_000,
    })
    mocks.invalidateWorkflowRunPermits.mockClear()

    await expect(useAuthStore.getState().setSession(tokens, newUser, {
      generation: 2,
      refreshToken: "stale-refresh",
    })).resolves.toBe(false)
    expect(mocks.invalidateWorkflowRunPermits).not.toHaveBeenCalled()

    await expect(useAuthStore.getState().setSession(tokens, newUser)).resolves.toBe(true)
    expect(mocks.invalidateWorkflowRunPermits).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState().user).toEqual(newUser)
  })

  it("keeps a cached balance stale when all transient profile retries fail", async () => {
    vi.useFakeTimers()
    const { useAuthStore } = await import("@/stores/auth-store")
    const { ApiError } = await import("@/lib/api-client")
    mocks.getProfile.mockRejectedValue(new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message: "offline",
    }))
    useAuthStore.setState({
      generation: 10,
      status: "authenticated",
      user: { id: 1, email: "user@example.com", username: "user", balance: 8.5 },
      profile: null,
      balanceFreshness: "stale",
      balanceVerifiedAt: null,
    })

    const refresh = useAuthStore.getState().refreshProfile({ silent: true, force: true })
    await vi.runAllTimersAsync()
    await expect(refresh).resolves.toBeNull()

    expect(mocks.getProfile).toHaveBeenCalledTimes(3)
    expect(useAuthStore.getState()).toMatchObject({
      balanceFreshness: "stale",
      balanceError: "offline",
      balanceRefreshing: false,
      user: { balance: 8.5 },
    })
  })

  it("marks a profile balance fresh, persists it, and merges concurrent refreshes", async () => {
    let releaseProfile: (() => void) | undefined
    mocks.getProfile.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        releaseProfile = resolve
      })
      return {
        id: 1,
        email: "user@example.com",
        username: "user",
        role: "user",
        balance: 0,
        status: "active",
        total_recharged: 0,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      }
    })
    const { useAuthStore } = await import("@/stores/auth-store")
    useAuthStore.setState({
      generation: 11,
      status: "authenticated",
      user: { id: 1, email: "user@example.com", username: "user", balance: 5 },
      profile: null,
      balanceFreshness: "stale",
      balanceVerifiedAt: null,
    })

    const first = useAuthStore.getState().refreshProfile({ silent: true, force: true })
    const second = useAuthStore.getState().refreshProfile({ silent: true, force: true })
    await vi.waitFor(() => expect(mocks.getProfile).toHaveBeenCalledTimes(1))
    releaseProfile?.()
    await expect(Promise.all([first, second])).resolves.toHaveLength(2)

    expect(mocks.getProfile).toHaveBeenCalledTimes(1)
    expect(mocks.setAuthUser).toHaveBeenCalledWith(expect.objectContaining({
      id: 1,
      balance: 0,
      balanceVerifiedAt: expect.any(Number),
    }))
    expect(useAuthStore.getState()).toMatchObject({
      balanceFreshness: "fresh",
      balanceError: null,
      balanceRefreshing: false,
      user: { balance: 0 },
      profile: { balance: 0 },
    })
  })

  it("does not retry a non-transient 401 profile failure", async () => {
    const { useAuthStore } = await import("@/stores/auth-store")
    const { ApiError } = await import("@/lib/api-client")
    mocks.getProfile.mockRejectedValue(new ApiError({
      status: 401,
      code: "TOKEN_EXPIRED",
      message: "expired",
    }))
    useAuthStore.setState({
      generation: 12,
      status: "authenticated",
      user: { id: 1, email: "user@example.com", username: "user" },
      profile: null,
      balanceFreshness: "unknown",
      balanceVerifiedAt: null,
    })

    await expect(useAuthStore.getState().refreshProfile({ silent: true, force: true })).resolves.toBeNull()
    expect(mocks.getProfile).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState().balanceFreshness).toBe("unknown")
  })

  it("ignores a profile response from an older account generation", async () => {
    let releaseProfile: (() => void) | undefined
    mocks.getProfile.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        releaseProfile = resolve
      })
      return {
        id: 1,
        email: "old@example.com",
        username: "old",
        role: "user",
        balance: 99,
        status: "active",
        total_recharged: 0,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      }
    })
    const { useAuthStore } = await import("@/stores/auth-store")
    useAuthStore.setState({
      generation: 20,
      status: "authenticated",
      user: { id: 1, email: "old@example.com", username: "old", balance: 1 },
      profile: null,
      balanceFreshness: "stale",
      balanceVerifiedAt: null,
    })

    const staleRefresh = useAuthStore.getState().refreshProfile({ silent: true, force: true })
    await vi.waitFor(() => expect(mocks.getProfile).toHaveBeenCalledTimes(1))
    useAuthStore.setState({
      generation: 21,
      status: "authenticated",
      user: { id: 2, email: "new@example.com", username: "new", balance: 3 },
      profile: null,
      balanceFreshness: "fresh",
      balanceVerifiedAt: Date.now(),
    })
    releaseProfile?.()
    await staleRefresh

    expect(mocks.setAuthUser).not.toHaveBeenCalled()
    expect(useAuthStore.getState()).toMatchObject({
      generation: 21,
      user: { id: 2, balance: 3 },
      balanceFreshness: "fresh",
    })
  })
})
