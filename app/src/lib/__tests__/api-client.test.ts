import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AuthTokens, AuthUser } from "@/lib/account-store"

type MockAuthStatus = "idle" | "authenticating" | "authenticated" | "unauthenticated"

type MockAuthState = {
  generation: number
  status: MockAuthStatus
  accessToken: string | null
  refreshToken: string | null
  expiresAt: number | null
  user: AuthUser | null
  setSession: ReturnType<typeof vi.fn>
  clearSession: ReturnType<typeof vi.fn>
  ensureAuthenticated: ReturnType<typeof vi.fn>
  refreshProfile: ReturnType<typeof vi.fn>
}

const mocks = vi.hoisted(() => {
  const authState: MockAuthState = {
    status: "authenticated",
    generation: 1,
    accessToken: "expired-access",
    refreshToken: "refresh-token",
    expiresAt: Date.now() - 1000,
    user: {
      id: 1,
      email: "tester@example.com",
      username: "tester",
    } as AuthUser,
    setSession: vi.fn(),
    clearSession: vi.fn(),
    ensureAuthenticated: vi.fn(),
    refreshProfile: vi.fn(),
  }

  return { authState }
})

vi.mock("@/stores/auth-store", () => ({
  useAuthStore: {
    getState: () => mocks.authState,
  },
}))

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}))

function jsonResponse(body: unknown, status = 200, statusText = "OK"): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: {
      "Content-Type": "application/json",
    },
  })
}

function getAuthorization(init: RequestInit | undefined): string {
  const headers = init?.headers
  if (headers instanceof Headers) {
    return headers.get("Authorization") ?? ""
  }
  return ""
}

describe("api-client refresh handling", () => {
  beforeEach(() => {
    vi.resetModules()
    mocks.authState.status = "authenticated"
    mocks.authState.generation = 1
    mocks.authState.accessToken = "expired-access"
    mocks.authState.refreshToken = "refresh-token"
    mocks.authState.expiresAt = Date.now() - 1000
    mocks.authState.setSession = vi.fn(async (
      tokens: AuthTokens,
      user: AuthUser | null,
      guard?: { generation: number; refreshToken: string },
    ) => {
      if (
        guard &&
        (mocks.authState.generation !== guard.generation || mocks.authState.refreshToken !== guard.refreshToken)
      ) {
        return false
      }
      mocks.authState.accessToken = tokens.accessToken
      mocks.authState.refreshToken = tokens.refreshToken
      mocks.authState.expiresAt = tokens.expiresAt
      mocks.authState.user = user ?? mocks.authState.user
      return true
    })
    mocks.authState.clearSession = vi.fn(async () => {
      mocks.authState.status = "unauthenticated"
      mocks.authState.generation += 1
      mocks.authState.accessToken = null
      mocks.authState.refreshToken = null
      mocks.authState.expiresAt = null
      mocks.authState.user = null
    })
    mocks.authState.ensureAuthenticated = vi.fn(async () => false)
    mocks.authState.refreshProfile = vi.fn(async () => null)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("shares one refresh request across concurrent 401 responses", async () => {
    let refreshCalls = 0

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input))

      if (url.pathname.endsWith("/auth/refresh")) {
        refreshCalls += 1
        await new Promise((resolve) => setTimeout(resolve, 10))
        return jsonResponse({
          code: 0,
          data: {
            access_token: "fresh-access",
            refresh_token: "fresh-refresh",
            expires_in: 3600,
          },
        })
      }

      if (getAuthorization(init) === "Bearer expired-access") {
        return jsonResponse(
          {
            code: "TOKEN_EXPIRED",
            message: "expired",
          },
          401,
          "Unauthorized",
        )
      }

      return jsonResponse({
        code: 0,
        data: {
          path: url.pathname,
        },
      })
    })

    vi.stubGlobal("fetch", fetchMock)

    const { apiGet } = await import("@/lib/api-client")

    const results = await Promise.all([
      apiGet<{ path: string }>("/user/profile"),
      apiGet<{ path: string }>("/keys"),
      apiGet<{ path: string }>("/usage/dashboard/stats"),
    ])

    expect(results.map((result) => result.path)).toEqual([
      "/api/v1/user/profile",
      "/api/v1/keys",
      "/api/v1/usage/dashboard/stats",
    ])
    expect(refreshCalls).toBe(1)
    expect(mocks.authState.setSession).toHaveBeenCalledTimes(1)
    expect(
      fetchMock.mock.calls.filter(([input]) => !String(input).endsWith("/auth/refresh")),
    ).toHaveLength(6)
    expect(
      fetchMock.mock.calls.filter(([, init]) => getAuthorization(init) === "Bearer fresh-access"),
    ).toHaveLength(3)
    expect(mocks.authState.clearSession).not.toHaveBeenCalled()
    expect(mocks.authState.ensureAuthenticated).not.toHaveBeenCalled()
  })

  it("commits the latest user and workflow entitlement from refresh", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith("/auth/refresh")) {
        return jsonResponse({
          code: 0,
          data: {
            access_token: "fresh-access",
            refresh_token: "fresh-refresh",
            expires_in: 3600,
            user: {
              id: 1,
              email: "latest@example.com",
              username: "latest",
            },
            workflow_entitlement: "signed-lease",
          },
        })
      }
      if (getAuthorization(init) === "Bearer expired-access") {
        return jsonResponse({ code: "TOKEN_EXPIRED", message: "expired" }, 401, "Unauthorized")
      }
      return jsonResponse({ code: 0, data: { ok: true } })
    })
    vi.stubGlobal("fetch", fetchMock)

    const { apiGet } = await import("@/lib/api-client")
    await expect(apiGet("/user/profile")).resolves.toEqual({ ok: true })
    expect(mocks.authState.setSession).toHaveBeenCalledWith(
      expect.objectContaining({ accessToken: "fresh-access", refreshToken: "fresh-refresh" }),
      expect.objectContaining({ email: "latest@example.com", username: "latest" }),
      { generation: 1, refreshToken: "refresh-token" },
      "signed-lease",
    )
  })

  it("does not restore a session when logout happens during refresh", async () => {
    let releaseRefresh: (() => void) | undefined
    const refreshBlocked = new Promise<void>((resolve) => {
      releaseRefresh = resolve
    })

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith("/auth/refresh")) {
        await refreshBlocked
        return jsonResponse({
          code: 0,
          data: {
            access_token: "stale-access",
            refresh_token: "stale-refresh",
            expires_in: 3600,
          },
        })
      }

      if (getAuthorization(init) === "Bearer expired-access") {
        return jsonResponse({ code: "TOKEN_EXPIRED", message: "expired" }, 401, "Unauthorized")
      }
      return jsonResponse({ code: 0, data: { ok: true } })
    })
    vi.stubGlobal("fetch", fetchMock)

    const { apiGet } = await import("@/lib/api-client")
    const request = apiGet("/user/profile")
    await vi.waitFor(() => {
      expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith("/auth/refresh"))).toBe(true)
    })

    mocks.authState.status = "unauthenticated"
    mocks.authState.generation += 1
    mocks.authState.accessToken = null
    mocks.authState.refreshToken = null
    releaseRefresh?.()

    await expect(request).rejects.toMatchObject({ code: "AUTH_STATE_CHANGED" })
    expect(mocks.authState.setSession).toHaveBeenCalledTimes(1)
    expect(mocks.authState.accessToken).toBeNull()
    expect(mocks.authState.refreshToken).toBeNull()
  })

  it("prompts for login and replays the request when refresh fails", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input))

      if (url.pathname.endsWith("/auth/refresh")) {
        return jsonResponse(
          {
            code: "REFRESH_TOKEN_INVALID",
            message: "refresh expired",
          },
          401,
          "Unauthorized",
        )
      }

      if (getAuthorization(init) === "Bearer logged-in-access") {
        return jsonResponse({
          code: 0,
          data: {
            path: url.pathname,
          },
        })
      }

      return jsonResponse(
        {
          code: "TOKEN_EXPIRED",
          message: "expired",
        },
        401,
        "Unauthorized",
      )
    })

    mocks.authState.ensureAuthenticated = vi.fn(async () => {
      mocks.authState.status = "authenticated"
      mocks.authState.accessToken = "logged-in-access"
      mocks.authState.refreshToken = "logged-in-refresh"
      mocks.authState.expiresAt = Date.now() + 3600_000
      return true
    })
    vi.stubGlobal("fetch", fetchMock)

    const { apiGet } = await import("@/lib/api-client")
    const result = await apiGet<{ path: string }>("/user/profile")

    expect(result.path).toBe("/api/v1/user/profile")
    expect(mocks.authState.clearSession).toHaveBeenCalledTimes(1)
    expect(mocks.authState.ensureAuthenticated).toHaveBeenCalledWith("会话已过期,请重新登录")
    expect(
      fetchMock.mock.calls.filter(([input]) => !String(input).endsWith("/auth/refresh")),
    ).toHaveLength(2)
    expect(
      fetchMock.mock.calls.some(([, init]) => getAuthorization(init) === "Bearer logged-in-access"),
    ).toBe(true)
  })

  it("preserves the session when refresh fails because the network is unavailable", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith("/auth/refresh")) {
        throw new TypeError("network unavailable")
      }
      return jsonResponse(
        { code: "TOKEN_EXPIRED", message: "expired" },
        401,
        "Unauthorized",
      )
    })
    vi.stubGlobal("fetch", fetchMock)

    const { apiGet } = await import("@/lib/api-client")
    await expect(apiGet("/user/profile")).rejects.toMatchObject({
      status: 0,
      code: "NETWORK_ERROR",
    })
    expect(mocks.authState.clearSession).not.toHaveBeenCalled()
    expect(mocks.authState.ensureAuthenticated).not.toHaveBeenCalled()
    expect(mocks.authState.refreshToken).toBe("refresh-token")
  })

  it("preserves the session when the refresh endpoint has a server error", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith("/auth/refresh")) {
        return jsonResponse(
          { code: "MAINTENANCE", message: "temporarily unavailable" },
          503,
          "Service Unavailable",
        )
      }
      return jsonResponse(
        { code: "TOKEN_EXPIRED", message: "expired" },
        401,
        "Unauthorized",
      )
    })
    vi.stubGlobal("fetch", fetchMock)

    const { apiGet } = await import("@/lib/api-client")
    await expect(apiGet("/user/profile")).rejects.toMatchObject({
      status: 503,
      code: "MAINTENANCE",
    })
    expect(mocks.authState.clearSession).not.toHaveBeenCalled()
    expect(mocks.authState.ensureAuthenticated).not.toHaveBeenCalled()
    expect(mocks.authState.refreshToken).toBe("refresh-token")
  })

  it("prompts anonymous users on 401 and replays after login", async () => {
    mocks.authState.status = "unauthenticated"
    mocks.authState.accessToken = null
    mocks.authState.refreshToken = null
    mocks.authState.expiresAt = null
    mocks.authState.user = null

    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (getAuthorization(init) === "Bearer logged-in-access") {
        return jsonResponse({
          code: 0,
          data: {
            ok: true,
          },
        })
      }

      return jsonResponse(
        {
          code: "TOKEN_EXPIRED",
          message: "expired",
        },
        401,
        "Unauthorized",
      )
    })

    mocks.authState.ensureAuthenticated = vi.fn(async () => {
      mocks.authState.status = "authenticated"
      mocks.authState.accessToken = "logged-in-access"
      mocks.authState.refreshToken = "logged-in-refresh"
      mocks.authState.expiresAt = Date.now() + 3600_000
      return true
    })
    vi.stubGlobal("fetch", fetchMock)

    const { apiPost } = await import("@/lib/api-client")
    await expect(apiPost<{ ok: boolean }>("/chat/test", { content: "hello" })).resolves.toEqual({
      ok: true,
    })
    expect(mocks.authState.clearSession).not.toHaveBeenCalled()
    expect(mocks.authState.ensureAuthenticated).toHaveBeenCalledWith("会话已过期,请重新登录")
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("throws SESSION_EXPIRED when the login prompt is cancelled", async () => {
    mocks.authState.status = "unauthenticated"
    mocks.authState.accessToken = null
    mocks.authState.refreshToken = null
    mocks.authState.expiresAt = null
    mocks.authState.user = null

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(
      {
        code: "TOKEN_EXPIRED",
        message: "expired",
      },
      401,
      "Unauthorized",
    )))

    const { apiGet } = await import("@/lib/api-client")
    await expect(apiGet("/user/profile")).rejects.toMatchObject({
      status: 401,
      code: "SESSION_EXPIRED",
      message: "登录已过期,请重新登录",
    })
    expect(mocks.authState.ensureAuthenticated).toHaveBeenCalledWith("会话已过期,请重新登录")
  })

  it("does not prompt or replay when retryOn401 is disabled", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(
      {
        code: "TOKEN_EXPIRED",
        message: "expired",
      },
      401,
      "Unauthorized",
    )))

    const { apiGet } = await import("@/lib/api-client")
    await expect(apiGet("/user/profile", undefined, { retryOn401: false })).rejects.toMatchObject({
      status: 401,
      code: "TOKEN_EXPIRED",
    })
    expect(mocks.authState.clearSession).not.toHaveBeenCalled()
    expect(mocks.authState.ensureAuthenticated).not.toHaveBeenCalled()
  })

  it("aborts browser requests at the configured timeout", async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => (
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))
      })
    ))
    vi.stubGlobal("fetch", fetchMock)

    const { apiGet } = await import("@/lib/api-client")
    const request = apiGet("/user/profile", undefined, { timeoutMs: 100, retryOn401: false })
    const rejected = expect(request).rejects.toMatchObject({
      status: 0,
      code: "REQUEST_TIMEOUT",
    })
    await vi.advanceTimersByTimeAsync(100)
    await rejected
  })

  it("passes the requested timeout through the Tauri account bridge", async () => {
    vi.stubGlobal("window", {
      __TAURI_INTERNALS__: {},
      location: { search: "" },
    })
    const { invoke } = await import("@tauri-apps/api/core")
    vi.mocked(invoke).mockResolvedValueOnce({
      status: 200,
      statusText: "OK",
      body: JSON.stringify({ code: 0, data: { ok: true } }),
    })

    const { apiGet } = await import("@/lib/api-client")
    await expect(apiGet("/auth/me", undefined, { timeoutMs: 8_000 })).resolves.toEqual({ ok: true })
    expect(invoke).toHaveBeenCalledWith("account_api_request", {
      request: expect.objectContaining({ timeoutMs: 8_000 }),
    })
  })

  it("silently recalibrates the cached balance after an insufficient-balance response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(
      {
        code: "INSUFFICIENT_BALANCE",
        message: "insufficient",
      },
      402,
      "Payment Required",
    )))

    const { apiGet } = await import("@/lib/api-client")
    await expect(apiGet("/usage/test", undefined, { retryOn401: false })).rejects.toMatchObject({
      code: "INSUFFICIENT_BALANCE",
    })
    await vi.waitFor(() => {
      expect(mocks.authState.refreshProfile).toHaveBeenCalledWith({
        silent: true,
        force: true,
      })
    })
  })

  it("maps Phase 6 account and LLM error codes before falling back", async () => {
    const { ApiError, getErrorMessage } = await import("@/lib/api-client")

    expect(
      getErrorMessage(new ApiError({
        status: 402,
        code: "INSUFFICIENT_BALANCE",
        message: "insufficient",
      })),
    ).toBe("榛果API 可用余额不足，请先充值")
    expect(
      getErrorMessage(new ApiError({
        status: 401,
        code: "KEY_ROTATED_REMOTE",
        message: "key rotated",
      })),
    ).toBe("API Key 已在其他设备更新,已自动同步")
    expect(
      getErrorMessage(new ApiError({
        status: 503,
        code: "LLM_UPSTREAM_ERROR",
        message: "upstream failed",
      })),
    ).toBe("LLM 服务暂时不可用,请稍后重试")
    expect(
      getErrorMessage(new ApiError({
        status: 500,
        code: "UNKNOWN_BACKEND_CODE",
        message: "Internal server error",
      })),
    ).toBe("请求失败,请稍后重试")
  })
})
