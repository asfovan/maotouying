import { afterEach, describe, expect, it } from "vitest"
import {
  canWriteTimelineEvents,
  decideTimelineWriteAccess,
} from "@/lib/timeline-write-access"
import { isTimelineEventsRelativePath } from "@/lib/timeline-config"
import { useWorkflowEntitlementStore } from "@/stores/workflow-entitlement-store"

function setLease(options: { isVip: boolean; allowed?: boolean; expired?: boolean }) {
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
      enabledWorkflows: ["timeline"],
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
  afterEach(() => {
    useWorkflowEntitlementStore.setState({ status: "missing", lease: null })
  })

  it("allows a valid VIP lease explicitly authorized for timeline", () => {
    setLease({ isVip: true })
    expect(canWriteTimelineEvents()).toBe(true)
  })

  it("keeps timeline writes VIP-only even if a non-VIP lease lists the workflow", () => {
    setLease({ isVip: false })
    expect(canWriteTimelineEvents()).toBe(false)
    expect(decideTimelineWriteAccess()).toMatchObject({ reason: "vip-required" })
  })

  it("does not turn an expired free-workflow lease into write access", () => {
    setLease({ isVip: true, expired: true })
    expect(canWriteTimelineEvents()).toBe(false)
  })

  it("recognizes the protected event file independent of path separators and casing", () => {
    expect(isTimelineEventsRelativePath(".zhenguo/timeline-events.json")).toBe(true)
    expect(isTimelineEventsRelativePath("\\.ZHENGUO\\TIMELINE-EVENTS.JSON")).toBe(true)
    expect(isTimelineEventsRelativePath(".zhenguo/timeline-index.json")).toBe(false)
  })
})
