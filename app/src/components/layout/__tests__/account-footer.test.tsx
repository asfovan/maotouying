import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const user = {
  id: 7,
  email: "lawyer@example.com",
  username: "lawyer",
  displayName: "张律师",
}

const profile = {
  id: 7,
  email: "lawyer@example.com",
  username: "张律师",
  role: "user",
  balance: 0,
  status: "active",
  total_recharged: 0,
  created_at: "2026-07-24T00:00:00.000Z",
  updated_at: "2026-07-24T00:00:00.000Z",
  avatar_url: "https://example.com/avatar.png",
}

const mocks = vi.hoisted(() => ({
  auth: {
    status: "unauthenticated",
    user: null as typeof user | null,
    profile: null as typeof profile | null,
  },
  app: {
    setActiveView: vi.fn(),
    setAccountTab: vi.fn(),
  },
}))

vi.mock("@/stores/auth-store", () => ({
  useAuthStore: (selector: (state: typeof mocks.auth) => unknown) => selector(mocks.auth),
}))

vi.mock("@/stores/app-store", () => ({
  useAppStore: (selector: (state: typeof mocks.app) => unknown) => selector(mocks.app),
}))

import { AccountFooter } from "@/components/layout/account-footer"

describe("AccountFooter", () => {
  beforeEach(() => {
    mocks.auth.status = "unauthenticated"
    mocks.auth.user = null
    mocks.auth.profile = null
    mocks.app.setActiveView.mockClear()
    mocks.app.setAccountTab.mockClear()
  })

  it("renders the authenticated username through the shadcn avatar", () => {
    mocks.auth.status = "authenticated"
    mocks.auth.user = user
    mocks.auth.profile = profile

    const html = renderToStaticMarkup(<AccountFooter collapsed={false} />)

    expect(html).toContain('data-slot="avatar"')
    expect(html).toContain('data-slot="avatar-fallback"')
    expect(html).toContain(">张</span>")
    expect(html).toContain("张律师")
    expect(html).toContain('aria-label="张律师，打开设置"')
  })

  it("keeps only the avatar visible in the collapsed sidebar", () => {
    mocks.auth.status = "authenticated"
    mocks.auth.user = user
    mocks.auth.profile = profile

    const html = renderToStaticMarkup(<AccountFooter collapsed />)

    expect(html).toContain('data-slot="avatar"')
    expect(html).toContain('aria-label="张律师，打开设置"')
    expect(html).not.toContain('class="min-w-0 flex-1 truncate"')
  })

  it("renders a settings entry for unauthenticated users", () => {
    const html = renderToStaticMarkup(<AccountFooter collapsed={false} />)

    expect(html).toContain("未登录")
    expect(html).toContain('aria-label="未登录，打开设置"')
    expect(html).toContain('data-slot="avatar-fallback"')
  })
})
