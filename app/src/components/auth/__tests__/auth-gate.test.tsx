import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  auth: {
    generation: 0,
    hydrated: false,
    status: "idle" as "idle" | "authenticating" | "authenticated" | "unauthenticated",
    user: null as null | { id: number; email: string; username: string },
    preserveWorkbench: false,
    sessionTransitioning: false,
    gateReason: "initial" as "initial" | "logout" | "session-expired" | "password-changed" | "missing-user",
    error: null as string | null,
    lockedUser: null as null | { id: number; email: string; username: string },
  },
}))

vi.mock("@/stores/auth-store", () => ({
  useAuthStore: Object.assign(
    (selector: (state: typeof mocks.auth) => unknown) => selector(mocks.auth),
    {
      getState: () => mocks.auth,
      setState: (patch: Partial<typeof mocks.auth>) => Object.assign(mocks.auth, patch),
      subscribe: vi.fn(() => vi.fn()),
    },
  ),
}))

vi.mock("@/hooks/use-public-settings", () => ({
  usePublicSettings: () => ({
    data: {
      registration_enabled: true,
      turnstile_enabled: false,
    },
    isLoading: false,
    error: null,
  }),
}))

import {
  AuthGate,
  withAuthHydrationTimeout,
} from "@/components/auth/auth-gate"

describe("AuthGate", () => {
  beforeEach(() => {
    Object.assign(mocks.auth, {
      generation: 0,
      hydrated: false,
      status: "idle",
      user: null,
      preserveWorkbench: false,
      sessionTransitioning: false,
      gateReason: "initial",
      error: null,
      lockedUser: null,
    })
  })

  it("shows startup recovery without mounting the workbench", () => {
    const html = renderToStaticMarkup(
      <AuthGate><div data-testid="workbench">workbench</div></AuthGate>,
    )

    expect(html).toContain("正在恢复登录状态")
    expect(html).toContain("猫头鹰 Logo")
    expect(html).not.toContain(">M<")
    expect(html).not.toContain("workbench")
  })

  it("stops waiting when local session recovery never settles", async () => {
    vi.useFakeTimers()
    const result = expect(withAuthHydrationTimeout(
      new Promise<void>(() => undefined),
      1_000,
    )).rejects.toThrow("读取本机登录状态超时")

    await vi.advanceTimersByTimeAsync(1_000)
    await result
    vi.useRealTimers()
  })

  it("mounts only the login surface when there is no cached session", () => {
    Object.assign(mocks.auth, { hydrated: true, status: "unauthenticated" })

    const html = renderToStaticMarkup(
      <AuthGate><div data-testid="workbench">workbench</div></AuthGate>,
    )

    expect(html).toContain("登录")
    expect(html).toContain("请输入邮箱地址")
    expect(html).not.toContain("data-testid=\"workbench\"")
  })

  it("mounts the workbench for a complete authenticated session", () => {
    Object.assign(mocks.auth, {
      hydrated: true,
      status: "authenticated",
      user: { id: 1, email: "lawyer@example.com", username: "lawyer" },
    })

    const html = renderToStaticMarkup(
      <AuthGate><div data-testid="workbench">workbench</div></AuthGate>,
    )

    expect(html).toContain('data-testid="workbench"')
    expect(html).toContain("workbench")
    expect(html).not.toContain("请输入邮箱地址")
  })
})
