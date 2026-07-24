import { describe, expect, it } from "vitest"
import {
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

describe("workflow entitlement lease", () => {
  it("marks a valid lease as expiring only inside the 15 minute window", () => {
    expect(isWorkflowEntitlementExpiring(lease({ expiresAtMs: NOW + 15 * 60_000 }), NOW)).toBe(true)
    expect(isWorkflowEntitlementExpiring(lease({ expiresAtMs: NOW + 15 * 60_000 + 1 }), NOW)).toBe(false)
  })
})
