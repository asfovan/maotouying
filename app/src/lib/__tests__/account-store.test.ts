import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => {
  const values = new Map<string, unknown>()
  const store = {
    get: vi.fn(async (key: string) => values.get(key)),
    set: vi.fn(async (key: string, value: unknown) => {
      values.set(key, value)
    }),
    delete: vi.fn(async (key: string) => {
      values.delete(key)
      return true
    }),
    clear: vi.fn(async () => values.clear()),
  }
  return { values, store }
})

vi.mock("@tauri-apps/plugin-store", () => ({
  load: vi.fn(async () => mocks.store),
}))

vi.mock("@/lib/secure-credential-store", () => ({
  deleteCredential: vi.fn(async () => undefined),
  getCredential: vi.fn(async () => null),
  isCredentialStoreAvailable: vi.fn(async () => false),
  setCredential: vi.fn(async () => undefined),
}))

import { getAuthUser, setAuthUser } from "@/lib/account-store"
import type { AuthUser } from "@/lib/account-store"

describe("account user cache", () => {
  beforeEach(() => {
    mocks.values.clear()
    vi.clearAllMocks()
  })

  it("never persists the subscription snapshot", async () => {
    const serverUser: AuthUser & { subscription: { is_vip: boolean; vip_expires_at: string } } = {
      id: 7,
      email: "lawyer@example.com",
      username: "lawyer",
      is_lawyer: true,
      subscription: {
        is_vip: true,
        vip_expires_at: "2099-01-01T00:00:00Z",
      },
    }
    await setAuthUser(serverUser)

    expect(mocks.values.get("authUser")).toEqual({
      id: 7,
      email: "lawyer@example.com",
      username: "lawyer",
      is_lawyer: true,
    })
  })

  it("sanitizes a locally tampered legacy VIP snapshot when reading", async () => {
    mocks.values.set("authUser", {
      id: 7,
      email: "lawyer@example.com",
      username: "lawyer",
      subscription: {
        is_vip: true,
        vip_expires_at: "2099-01-01T00:00:00Z",
      },
    })

    await expect(getAuthUser()).resolves.toEqual({
      id: 7,
      email: "lawyer@example.com",
      username: "lawyer",
    })
    expect(mocks.values.get("authUser")).not.toHaveProperty("subscription")
  })

  it("persists the last verified balance without persisting unrelated account snapshots", async () => {
    await setAuthUser({
      id: 7,
      email: "lawyer@example.com",
      username: "lawyer",
      balance: 12.5,
      balanceVerifiedAt: 1_700_000_000_000,
    })

    await expect(getAuthUser()).resolves.toEqual({
      id: 7,
      email: "lawyer@example.com",
      username: "lawyer",
      balance: 12.5,
      balanceVerifiedAt: 1_700_000_000_000,
    })
  })
})
