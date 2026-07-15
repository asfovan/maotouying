import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  getAuthTokens: vi.fn(),
  getAuthUser: vi.fn(),
  setAuthTokens: vi.fn(),
  setAuthUser: vi.fn(),
  clearAccount: vi.fn(),
  me: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  syncManagedGatewayKeyFromAccount: vi.fn(),
  saveLlmConfig: vi.fn(),
  setLlmConfig: vi.fn(),
}))

vi.mock("@/lib/account-store", () => ({
  getAuthTokens: mocks.getAuthTokens,
  getAuthUser: mocks.getAuthUser,
  setAuthTokens: mocks.setAuthTokens,
  setAuthUser: mocks.setAuthUser,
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
  getProfile: vi.fn(),
  changePassword: vi.fn(),
}))

vi.mock("@/lib/account-key-sync", () => ({
  syncManagedGatewayKeyFromAccount: mocks.syncManagedGatewayKeyFromAccount,
}))

vi.mock("@/lib/project-store", () => ({
  saveLlmConfig: mocks.saveLlmConfig,
}))

vi.mock("@/stores/app-store", () => ({
  useAppStore: {
    getState: () => ({
      llmConfig: {
        apiKeys: { openai: "managed", anthropic: "managed" },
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

    constructor(status = 500, code = "TEST") {
      super(code)
      this.status = status
      this.code = code
    }
  }
  return {
    ApiError,
    getErrorMessage: (error: unknown) => error instanceof Error ? error.message : String(error),
  }
})

describe("auth store persistence races", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mocks.clearAccount.mockResolvedValue(undefined)
    mocks.setAuthUser.mockResolvedValue(undefined)
    mocks.saveLlmConfig.mockResolvedValue(undefined)
    mocks.syncManagedGatewayKeyFromAccount.mockResolvedValue(true)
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
    mocks.me.mockResolvedValue(user)

    let releaseTokenWrite: (() => void) | undefined
    const tokenWriteStarted = new Promise<void>((resolve) => {
      mocks.setAuthTokens.mockImplementationOnce(async () => {
        resolve()
        await new Promise<void>((release) => {
          releaseTokenWrite = release
        })
      })
    })

    const { useAuthStore } = await import("@/stores/auth-store")
    const hydration = useAuthStore.getState().hydrate()
    await tokenWriteStarted

    const logoutPersistence = useAuthStore.getState().clearSession()
    releaseTokenWrite?.()

    await Promise.all([hydration, logoutPersistence])

    expect(mocks.clearAccount).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState().status).toBe("unauthenticated")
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
    expect(mocks.saveLlmConfig).not.toHaveBeenCalled()
  })
})
