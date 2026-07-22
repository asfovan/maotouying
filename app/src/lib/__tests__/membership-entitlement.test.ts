import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  refreshUser: vi.fn(),
  lease: null as null | { vipExpiresAt: string | null },
}))

vi.mock("@/stores/auth-store", () => ({
  useAuthStore: {
    getState: () => ({ refreshUser: mocks.refreshUser }),
  },
}))

vi.mock("@/stores/workflow-entitlement-store", () => ({
  useWorkflowEntitlementStore: {
    getState: () => ({ lease: mocks.lease }),
  },
}))

import { refreshMembershipEntitlement } from "@/lib/membership-entitlement"

describe("membership entitlement refresh", () => {
  beforeEach(() => {
    mocks.refreshUser.mockReset()
    mocks.refreshUser.mockImplementation(async () => {
      mocks.lease = { vipExpiresAt: "2027-01-01T00:00:00Z" }
      return { id: 1 }
    })
    mocks.lease = null
  })

  it("returns the verified lease expiry after purchase or redemption refresh", async () => {
    await expect(refreshMembershipEntitlement()).resolves.toBe("2027-01-01T00:00:00Z")
    expect(mocks.refreshUser).toHaveBeenCalledTimes(1)
  })
})
