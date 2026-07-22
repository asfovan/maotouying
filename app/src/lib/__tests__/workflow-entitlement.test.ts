import { describe, expect, it } from "vitest"
import {
  decideWorkflowAccess,
  isWorkflowEntitlementExpiring,
  type WorkflowEntitlementVerification,
} from "@/lib/workflow-entitlement"

const NOW = 1_800_000_000_000

function lease(
  patch: Partial<WorkflowEntitlementVerification> = {},
): WorkflowEntitlementVerification {
  return {
    status: "valid",
    kid: "test-current",
    userId: 42,
    product: "lawyer",
    isVip: true,
    vipExpiresAt: "2027-01-01T00:00:00Z",
    enabledWorkflows: ["contract_review", "document_desensitization"],
    allowedWorkflows: ["contract_review", "document_desensitization"],
    freeWorkflows: ["document_desensitization"],
    issuedAtMs: NOW - 60_000,
    notBeforeMs: NOW - 60_000,
    expiresAtMs: NOW + 60 * 60_000,
    ...patch,
  }
}

describe("workflow entitlement access", () => {
  it("uses only the verified workflow lists for access", () => {
    expect(decideWorkflowAccess(lease(), "contract_review", NOW)).toEqual({
      allowed: true,
      reason: "lease",
    })
    expect(decideWorkflowAccess(lease({
      isVip: true,
      allowedWorkflows: [],
    }), "contract_review", NOW)).toMatchObject({
      allowed: false,
      reason: "vip-required",
    })
  })

  it("distinguishes missing verification, disabled workflows, and VIP shortage", () => {
    expect(decideWorkflowAccess(null, "contract_review", NOW)).toMatchObject({
      allowed: false,
      reason: "pending-verification",
    })
    expect(decideWorkflowAccess(lease(), "timeline", NOW)).toMatchObject({
      allowed: false,
      reason: "disabled",
    })
    expect(decideWorkflowAccess(lease({
      isVip: false,
      allowedWorkflows: ["document_desensitization"],
    }), "contract_review", NOW)).toMatchObject({
      allowed: false,
      reason: "vip-required",
    })
  })

  it("locks new VIP work after expiry while retaining signed free workflows", () => {
    const expired = lease({
      status: "expired",
      expiresAtMs: NOW - 1,
    })
    expect(decideWorkflowAccess(expired, "contract_review", NOW)).toMatchObject({
      allowed: false,
      reason: "verification-required",
      message: "会员状态需要联网验证。",
    })
    expect(decideWorkflowAccess(expired, "document_desensitization", NOW)).toEqual({
      allowed: true,
      reason: "free-after-expiry",
    })
  })

  it("marks a valid lease as expiring only inside the 15 minute window", () => {
    expect(isWorkflowEntitlementExpiring(lease({ expiresAtMs: NOW + 15 * 60_000 }), NOW)).toBe(true)
    expect(isWorkflowEntitlementExpiring(lease({ expiresAtMs: NOW + 15 * 60_000 + 1 }), NOW)).toBe(false)
  })
})
