import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  createLlmAccessError,
  getLlmAccessDecision,
} from "@/lib/llm-access"
import { useAuthStore } from "@/stores/auth-store"
import { useWorkflowEntitlementStore } from "@/stores/workflow-entitlement-store"
import type { WorkflowEntitlementVerification } from "@/lib/workflow-entitlement"

const USER_ID = 7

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
  userId?: number
  isVip?: boolean
  expired?: boolean
} = {}) {
  const now = Date.now()
  const expired = options.expired ?? false
  const lease: WorkflowEntitlementVerification = {
    status: expired ? "expired" : "valid",
    kid: "test-key",
    userId: options.userId ?? USER_ID,
    product: "lawyer",
    isVip: options.isVip ?? true,
    vipExpiresAt: null,
    enabledWorkflows: ["contract_review", "evidence_book", "timeline", "document_desensitization"],
    allowedWorkflows: ["contract_review", "evidence_book", "timeline", "document_desensitization"],
    freeWorkflows: ["contract_review", "evidence_book", "timeline", "document_desensitization"],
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

describe("LLM membership access", () => {
  beforeEach(() => {
    setAuthenticatedUser()
    useWorkflowEntitlementStore.setState({
      status: "uninitialized",
      lease: null,
      error: null,
      refreshError: null,
    })
  })

  afterEach(() => {
    useAuthStore.setState({ status: "unauthenticated", user: null })
    useWorkflowEntitlementStore.setState({ status: "missing", lease: null })
  })

  it("allows only a valid signed membership for the current user", () => {
    setLease()
    expect(getLlmAccessDecision()).toEqual({
      allowed: true,
      reason: "verified-membership",
    })

    setLease({ isVip: false })
    expect(getLlmAccessDecision()).toMatchObject({
      allowed: false,
      reason: "membership-required",
      action: "membership",
    })

    setLease({ userId: USER_ID + 1 })
    expect(getLlmAccessDecision()).toMatchObject({
      allowed: false,
      reason: "verification-required",
      action: "refresh",
    })

    setLease({ expired: true })
    expect(getLlmAccessDecision()).toMatchObject({
      allowed: false,
      reason: "verification-required",
    })
  })

  it("distinguishes pending verification, missing leases, and login", () => {
    expect(getLlmAccessDecision()).toMatchObject({
      allowed: false,
      reason: "pending-verification",
    })

    useWorkflowEntitlementStore.setState({ status: "missing", lease: null })
    expect(getLlmAccessDecision()).toMatchObject({
      allowed: false,
      reason: "verification-required",
    })

    useAuthStore.setState({ status: "unauthenticated", user: null })
    expect(getLlmAccessDecision()).toMatchObject({
      allowed: false,
      reason: "login-required",
    })
  })

  it("creates a structured membership error for kernel callers", () => {
    setLease({ isVip: false })
    const decision = getLlmAccessDecision()
    expect(decision.allowed).toBe(false)
    if (decision.allowed) return

    expect(createLlmAccessError(decision)).toMatchObject({
      code: "MEMBERSHIP_REQUIRED",
      title: "需要猫头鹰会员",
      detail: "当前账号尚未开通猫头鹰会员。",
    })
  })
})
