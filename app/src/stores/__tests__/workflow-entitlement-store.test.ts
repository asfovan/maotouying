import { beforeEach, describe, expect, it, vi } from "vitest"
import type { WorkflowEntitlementVerification } from "@/lib/workflow-entitlement"

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  store: vi.fn(),
  clear: vi.fn(),
}))

vi.mock("@/lib/workflow-entitlement", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/workflow-entitlement")>()
  return {
    ...original,
    loadWorkflowEntitlement: mocks.load,
    storeWorkflowEntitlement: mocks.store,
    clearWorkflowEntitlement: mocks.clear,
  }
})

import { useWorkflowEntitlementStore } from "@/stores/workflow-entitlement-store"

function lease(patch: Partial<WorkflowEntitlementVerification> = {}): WorkflowEntitlementVerification {
  return {
    status: "valid",
    kid: "test",
    userId: 1,
    product: "lawyer",
    isVip: true,
    vipExpiresAt: null,
    enabledWorkflows: ["contract_review"],
    allowedWorkflows: ["contract_review"],
    freeWorkflows: [],
    issuedAtMs: Date.now() - 60_000,
    notBeforeMs: Date.now() - 60_000,
    expiresAtMs: Date.now() + 60 * 60_000,
    ...patch,
  }
}

describe("workflow entitlement store", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useWorkflowEntitlementStore.setState({
      status: "uninitialized",
      lease: null,
      error: null,
      refreshError: null,
    })
  })

  it("restores a verified local lease during startup", async () => {
    const restored = lease()
    mocks.load.mockResolvedValue(restored)
    await expect(useWorkflowEntitlementStore.getState().hydrate(1)).resolves.toEqual(restored)
    expect(useWorkflowEntitlementStore.getState()).toMatchObject({
      status: "valid",
      lease: restored,
      error: null,
    })
  })

  it("retains signed expired claims so free workflows can remain available", async () => {
    const restored = lease({ status: "expired", expiresAtMs: Date.now() - 1 })
    mocks.load.mockResolvedValue(restored)
    await useWorkflowEntitlementStore.getState().hydrate(1)
    expect(useWorkflowEntitlementStore.getState()).toMatchObject({
      status: "expired",
      lease: restored,
    })
  })

  it("marks a corrupt local credential invalid and exposes no lease", async () => {
    mocks.load.mockRejectedValue(new Error("signature invalid"))
    await expect(useWorkflowEntitlementStore.getState().hydrate(1)).resolves.toBeNull()
    expect(useWorkflowEntitlementStore.getState()).toMatchObject({
      status: "invalid",
      lease: null,
      error: "signature invalid",
    })
  })
})
