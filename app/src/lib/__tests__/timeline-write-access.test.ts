import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { assertTimelineWriteAccess } from "@/lib/timeline-write-access"
import { isTimelineEventsRelativePath } from "@/lib/timeline-config"
import { useAuthStore } from "@/stores/auth-store"
import { useWorkflowEntitlementStore } from "@/stores/workflow-entitlement-store"

function setLease(options: {
  isVip: boolean
  allowed?: boolean
  enabled?: boolean
  expired?: boolean
}) {
  const now = Date.now()
  useWorkflowEntitlementStore.setState({
    status: options.expired ? "expired" : "valid",
    lease: {
      status: options.expired ? "expired" : "valid",
      kid: "test",
      userId: 1,
      product: "lawyer",
      isVip: options.isVip,
      vipExpiresAt: null,
      enabledWorkflows: options.enabled === false ? [] : ["timeline"],
      allowedWorkflows: options.allowed === false ? [] : ["timeline"],
      freeWorkflows: ["timeline"],
      issuedAtMs: now,
      notBeforeMs: now,
      expiresAtMs: options.expired ? now - 1 : now + 60_000,
    },
    error: null,
    refreshError: null,
  })
}

describe("timeline write access", () => {
  beforeEach(() => {
    useAuthStore.setState({
      status: "authenticated",
      user: {
        id: 1,
        email: "user@example.com",
        username: "user",
      },
    })
  })

  afterEach(() => {
    useAuthStore.setState({ status: "unauthenticated", user: null })
    useWorkflowEntitlementStore.setState({ status: "missing", lease: null })
  })

  it("allows a valid lease with the timeline workflow enabled", () => {
    setLease({ isVip: true })
    expect(() => assertTimelineWriteAccess()).not.toThrow()
  })

  it("does not use membership state as timeline write authority", () => {
    setLease({ isVip: false })
    expect(() => assertTimelineWriteAccess()).not.toThrow()
  })

  it("ignores the legacy allowed workflow list", () => {
    setLease({ isVip: true, allowed: false })
    expect(() => assertTimelineWriteAccess()).not.toThrow()
  })

  it("rejects timeline writes when the signed lease disables the workflow", () => {
    setLease({ isVip: true, enabled: false })
    expect(() => assertTimelineWriteAccess()).toThrow("PERMISSION_DENIED")
  })

  it("does not turn an expired free-workflow lease into write access", () => {
    setLease({ isVip: true, expired: true })
    expect(() => assertTimelineWriteAccess()).toThrow("PERMISSION_DENIED")
  })

  it("recognizes the protected event file independent of path separators and casing", () => {
    expect(isTimelineEventsRelativePath(".zhenguo/timeline-events.json")).toBe(true)
    expect(isTimelineEventsRelativePath("\\.ZHENGUO\\TIMELINE-EVENTS.JSON")).toBe(true)
    expect(isTimelineEventsRelativePath(".zhenguo/timeline-index.json")).toBe(false)
  })
})
