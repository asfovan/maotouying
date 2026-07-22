import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  assistant: false,
  authState: {
    status: "authenticated",
    refreshUser: vi.fn(),
    reloadSharedSession: vi.fn(),
  },
  entitlementState: {
    status: "valid",
    lease: null as null | {
      status: "valid" | "expired"
      expiresAtMs: number
    },
    refreshError: null as string | null,
    markRefreshError: vi.fn(),
    refreshClock: vi.fn(),
  },
  sharedChangedHandler: null as null | (() => void | Promise<void>),
  sharedRefreshHandler: null as null | (() => void | Promise<void>),
  focusHandler: null as null | ((event: { payload: boolean }) => void),
}))

vi.mock("@/stores/auth-store", () => ({
  useAuthStore: Object.assign(
    (selector: (state: typeof mocks.authState) => unknown) => selector(mocks.authState),
    {
      getState: () => mocks.authState,
      subscribe: vi.fn(() => vi.fn()),
    },
  ),
}))

vi.mock("@/stores/workflow-entitlement-store", () => ({
  useWorkflowEntitlementStore: Object.assign(
    (selector: (state: typeof mocks.entitlementState) => unknown) => selector(mocks.entitlementState),
    {
      getState: () => mocks.entitlementState,
      subscribe: vi.fn(() => vi.fn()),
    },
  ),
}))

vi.mock("@/lib/shared-auth", () => ({
  isAssistantWindow: () => mocks.assistant,
  listenForSharedAuthChanged: vi.fn(async (handler: () => void | Promise<void>) => {
    mocks.sharedChangedHandler = handler
    return vi.fn()
  }),
  listenForSharedAuthRefreshRequest: vi.fn(async (handler: () => void | Promise<void>) => {
    mocks.sharedRefreshHandler = handler
    return vi.fn()
  }),
  notifySharedAuthChanged: vi.fn(async () => undefined),
}))

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    onFocusChanged: vi.fn(async (handler: (event: { payload: boolean }) => void) => {
      mocks.focusHandler = handler
      return vi.fn()
    }),
  }),
}))

vi.mock("@/lib/api-client", () => ({
  getErrorMessage: (error: unknown) => error instanceof Error ? error.message : String(error),
}))

import { setupWorkflowEntitlementLifecycle } from "@/lib/workflow-entitlement-lifecycle"

describe("workflow entitlement lifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-07-22T04:00:00Z"))
    vi.stubGlobal("window", {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    })
    mocks.assistant = false
    mocks.authState.status = "authenticated"
    mocks.authState.refreshUser.mockReset()
    mocks.authState.reloadSharedSession.mockReset()
    mocks.entitlementState.status = "valid"
    mocks.entitlementState.lease = {
      status: "valid",
      expiresAtMs: Date.now() + 16 * 60_000,
    }
    mocks.entitlementState.refreshError = null
    mocks.entitlementState.markRefreshError.mockReset()
    mocks.entitlementState.refreshClock.mockReset()
    mocks.sharedChangedHandler = null
    mocks.sharedRefreshHandler = null
    mocks.focusHandler = null
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("refreshes fifteen minutes before expiry without polling on page actions", async () => {
    mocks.authState.refreshUser.mockResolvedValue({ id: 1 })
    const cleanup = await setupWorkflowEntitlementLifecycle()

    await vi.advanceTimersByTimeAsync(59_999)
    expect(mocks.authState.refreshUser).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(mocks.authState.refreshUser).toHaveBeenCalledTimes(1)
    cleanup()
  })

  it("retries failures with 1 minute then 5 minute backoff", async () => {
    mocks.authState.refreshUser.mockResolvedValue(null)
    const cleanup = await setupWorkflowEntitlementLifecycle()

    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.authState.refreshUser).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.authState.refreshUser).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 1)
    expect(mocks.authState.refreshUser).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(mocks.authState.refreshUser).toHaveBeenCalledTimes(3)
    cleanup()
  })

  it("does not bypass retry backoff when the cached lease expires", async () => {
    mocks.entitlementState.status = "expiring"
    mocks.entitlementState.lease = {
      status: "valid",
      expiresAtMs: Date.now() + 30_000,
    }
    mocks.authState.refreshUser.mockResolvedValue(null)
    const cleanup = await setupWorkflowEntitlementLifecycle()

    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.authState.refreshUser).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(30_100)
    expect(mocks.entitlementState.refreshClock).toHaveBeenCalledTimes(1)
    expect(mocks.authState.refreshUser).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(29_900)
    expect(mocks.authState.refreshUser).toHaveBeenCalledTimes(2)
    cleanup()
  })

  it("retries a bad remote lease while retaining a valid cached lease", async () => {
    mocks.entitlementState.lease = {
      status: "valid",
      expiresAtMs: Date.now() + 16 * 60_000,
    }
    mocks.authState.refreshUser.mockImplementation(async () => {
      mocks.entitlementState.refreshError = "授权租约签名无效"
      return { id: 1 }
    })
    const cleanup = await setupWorkflowEntitlementLifecycle()

    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.authState.refreshUser).toHaveBeenCalledTimes(1)
    expect(mocks.entitlementState.markRefreshError)
      .toHaveBeenLastCalledWith("授权租约签名无效")
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.authState.refreshUser).toHaveBeenCalledTimes(2)
    cleanup()
  })

  it("only refreshes on focus when the lease needs calibration", async () => {
    mocks.entitlementState.lease = {
      status: "valid",
      expiresAtMs: Date.now() + 2 * 60 * 60_000,
    }
    mocks.authState.refreshUser.mockResolvedValue({ id: 1 })
    const cleanup = await setupWorkflowEntitlementLifecycle()

    mocks.focusHandler?.({ payload: true })
    await Promise.resolve()
    expect(mocks.authState.refreshUser).not.toHaveBeenCalled()

    mocks.entitlementState.status = "expiring"
    mocks.focusHandler?.({ payload: true })
    await Promise.resolve()
    expect(mocks.authState.refreshUser).toHaveBeenCalledTimes(1)
    cleanup()
  })

  it("makes assistant windows reload shared credentials without remote refresh", async () => {
    mocks.assistant = true
    const cleanup = await setupWorkflowEntitlementLifecycle()
    expect(mocks.sharedChangedHandler).not.toBeNull()

    await mocks.sharedChangedHandler?.()
    expect(mocks.authState.reloadSharedSession).toHaveBeenCalledTimes(1)
    expect(mocks.authState.refreshUser).not.toHaveBeenCalled()
    cleanup()
  })
})
