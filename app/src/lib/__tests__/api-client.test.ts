import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AuthTokens, AuthUser } from "@/lib/account-store"

const mocks = vi.hoisted(() => {
  const authState = {
    accessToken: "expired-access",
    refreshToken: "refresh-token",
    expiresAt: Date.now() - 1000,
    user: {
      id: 1,
      email: "tester@example.com",
      username: "tester",
    } as AuthUser,
    setSession: vi.fn(),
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
    mocks.authState.accessToken = "expired-access"
    mocks.authState.refreshToken = "refresh-token"
    mocks.authState.expiresAt = Date.now() - 1000
    mocks.authState.setSession = vi.fn(async (tokens: AuthTokens, user: AuthUser | null) => {
      mocks.authState.accessToken = tokens.accessToken
      mocks.authState.refreshToken = tokens.refreshToken
      mocks.authState.expiresAt = tokens.expiresAt
      mocks.authState.user = user ?? mocks.authState.user
    })
  })

  afterEach(() => {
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
  })

  it("maps Phase 6 account and LLM error codes before falling back", async () => {
    const { ApiError, getErrorMessage } = await import("@/lib/api-client")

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
