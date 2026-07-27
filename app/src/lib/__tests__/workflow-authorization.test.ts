import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  assertWorkflowRunPermit,
  beginWorkflowRun,
  bindWorkflowRunPermitToAbortSignal,
  finishWorkflowRun,
  getWorkflowActionDecision,
} from "@/lib/workflow-authorization"
import { invalidateWorkflowRunPermits } from "@/lib/workflow-run-permit-registry"
import { useAuthStore } from "@/stores/auth-store"
import { useWorkflowEntitlementStore } from "@/stores/workflow-entitlement-store"
import type { WorkflowEntitlementVerification } from "@/lib/workflow-entitlement"

const USER_ID = 1

function setAuthenticatedUser(userId = USER_ID) {
  useAuthStore.setState({
    status: "authenticated",
    user: {
      id: userId,
      email: `user-${userId}@example.com`,
      username: `user-${userId}`,
    },
  })
}

function setLease(options: {
  workflowKey: string
  userId?: number
  enabled?: boolean
  allowed?: boolean
  free?: boolean
  expired?: boolean
  isVip?: boolean
}) {
  const now = Date.now()
  const workflowKey = options.workflowKey
  const expired = options.expired ?? false
  const lease: WorkflowEntitlementVerification = {
    status: expired ? "expired" : "valid",
    kid: "test-key",
    userId: options.userId ?? USER_ID,
    product: "lawyer",
    isVip: options.isVip ?? false,
    vipExpiresAt: null,
    enabledWorkflows: options.enabled === false ? [] : [workflowKey],
    allowedWorkflows: options.allowed === false ? [] : [workflowKey],
    freeWorkflows: options.free ? [workflowKey] : [],
    issuedAtMs: now - 1_000,
    notBeforeMs: now - 1_000,
    expiresAtMs: expired ? now - 1 : now + 60_000,
  }

  useWorkflowEntitlementStore.setState({
    status: expired ? "expired" : "valid",
    lease,
    error: null,
    refreshError: null,
  })
}

describe("workflow authorization", () => {
  beforeEach(() => {
    vi.useRealTimers()
    invalidateWorkflowRunPermits()
    setAuthenticatedUser()
    useWorkflowEntitlementStore.setState({
      status: "missing",
      lease: null,
      error: null,
      refreshError: null,
    })
  })

  afterEach(() => {
    invalidateWorkflowRunPermits()
    useAuthStore.setState({ status: "unauthenticated", user: null })
    useWorkflowEntitlementStore.setState({ status: "missing", lease: null })
  })

  it("requires login before allowing local workflow data access", () => {
    useAuthStore.setState({ status: "unauthenticated", user: null })

    for (const capability of ["view", "prepare", "export"] as const) {
      expect(getWorkflowActionDecision("evidence_book", capability)).toMatchObject({
        allowed: false,
        reason: "login-required",
      })
    }

    setAuthenticatedUser()
    for (const capability of ["view", "prepare", "export"] as const) {
      expect(getWorkflowActionDecision("evidence_book", capability)).toEqual({
        allowed: true,
        reason: "local-data",
      })
    }
  })

  it("uses signed enabled and allowed workflow lists as the VIP authority", () => {
    setLease({ workflowKey: "timeline", isVip: false })
    expect(getWorkflowActionDecision("timeline", "execute")).toEqual({
      allowed: true,
      reason: "lease",
    })
    expect(getWorkflowActionDecision("timeline", "mutate")).toEqual({
      allowed: true,
      reason: "lease",
    })

    setLease({ workflowKey: "timeline", allowed: false, isVip: true })
    expect(getWorkflowActionDecision("timeline", "execute")).toMatchObject({
      allowed: false,
      reason: "vip-required",
    })

    setLease({ workflowKey: "timeline", enabled: false, isVip: true })
    expect(getWorkflowActionDecision("timeline", "execute")).toMatchObject({
      allowed: false,
      reason: "disabled",
    })
  })

  it("distinguishes pending, missing, mismatched, and expired VIP authorization", () => {
    useWorkflowEntitlementStore.setState({ status: "uninitialized", lease: null })
    expect(getWorkflowActionDecision("contract_review", "execute")).toMatchObject({
      allowed: false,
      reason: "pending-verification",
    })

    useWorkflowEntitlementStore.setState({ status: "missing", lease: null })
    expect(getWorkflowActionDecision("contract_review", "execute")).toMatchObject({
      allowed: false,
      reason: "verification-required",
    })

    setLease({ workflowKey: "contract_review", userId: USER_ID + 1 })
    expect(getWorkflowActionDecision("contract_review", "execute")).toMatchObject({
      allowed: false,
      reason: "verification-required",
    })

    setLease({ workflowKey: "contract_review", expired: true, free: true })
    expect(getWorkflowActionDecision("contract_review", "execute")).toMatchObject({
      allowed: false,
      reason: "verification-required",
    })
  })

  it("keeps the currently free desensitization workflow available from signed leases", () => {
    setLease({
      workflowKey: "document_desensitization",
      allowed: false,
      free: true,
    })
    expect(getWorkflowActionDecision("document_desensitization", "execute")).toEqual({
      allowed: true,
      reason: "free-lease",
    })

    setLease({
      workflowKey: "document_desensitization",
      allowed: false,
      free: true,
      expired: true,
    })
    expect(getWorkflowActionDecision("document_desensitization", "execute")).toMatchObject({
      allowed: false,
      reason: "verification-required",
    })

    setLease({
      workflowKey: "document_desensitization",
      enabled: false,
      allowed: false,
      free: true,
    })
    expect(getWorkflowActionDecision("document_desensitization", "execute")).toMatchObject({
      allowed: false,
      reason: "disabled",
    })
  })

  it("lets an authorized run finish after lease expiry but rejects a new run", () => {
    setLease({ workflowKey: "timeline" })
    const permit = beginWorkflowRun("timeline")
    expect(() => assertWorkflowRunPermit(permit, "contract_review")).toThrow(
      "PERMISSION_DENIED",
    )

    setLease({ workflowKey: "timeline", expired: true })
    expect(() => assertWorkflowRunPermit(permit, "timeline")).not.toThrow()
    expect(() => beginWorkflowRun("timeline")).toThrow("PERMISSION_DENIED")

    finishWorkflowRun(permit)
    expect(() => assertWorkflowRunPermit(permit, "timeline")).toThrow("PERMISSION_DENIED")
  })

  it("revokes run permits on cancellation, logout, user switch, and app restart", () => {
    setLease({ workflowKey: "evidence_book" })
    const cancelledPermit = beginWorkflowRun("evidence_book")
    const controller = new AbortController()
    const unbind = bindWorkflowRunPermitToAbortSignal(cancelledPermit, controller.signal)
    controller.abort()
    expect(() => assertWorkflowRunPermit(cancelledPermit, "evidence_book")).toThrow(
      "PERMISSION_DENIED",
    )
    unbind()

    const logoutPermit = beginWorkflowRun("evidence_book")
    useAuthStore.setState({ status: "unauthenticated", user: null })
    expect(() => assertWorkflowRunPermit(logoutPermit, "evidence_book")).toThrow(
      "PERMISSION_DENIED",
    )

    setAuthenticatedUser()
    const switchedPermit = beginWorkflowRun("evidence_book")
    setAuthenticatedUser(USER_ID + 1)
    expect(() => assertWorkflowRunPermit(switchedPermit, "evidence_book")).toThrow(
      "PERMISSION_DENIED",
    )

    setAuthenticatedUser()
    const restartPermit = beginWorkflowRun("evidence_book")
    invalidateWorkflowRunPermits()
    expect(() => assertWorkflowRunPermit(restartPermit, "evidence_book")).toThrow(
      "PERMISSION_DENIED",
    )
  })
})
