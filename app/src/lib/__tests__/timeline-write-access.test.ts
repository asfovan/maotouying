import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { WorkflowConfig } from "@/lib/api/workflows"
import { assertTimelineWriteAccess } from "@/lib/timeline-write-access"
import { isTimelineEventsRelativePath } from "@/lib/timeline-config"
import { useAuthStore } from "@/stores/auth-store"

const catalogState = vi.hoisted(() => ({
  configs: [] as WorkflowConfig[],
  ready: true,
}))

vi.mock("@/hooks/use-workflow-configs", () => ({
  getWorkflowCatalogAuthorizationSnapshot: () => ({
    data: catalogState.configs,
    authorizationReady: catalogState.ready,
  }),
  useWorkflowConfigs: () => ({
    data: catalogState.configs,
    authorizationReady: catalogState.ready,
  }),
}))

function timelineConfig(enabled = true): WorkflowConfig {
  return {
    key: "timeline",
    triggerable_in_chat: true,
    official: true,
    sort_order: 30,
    enabled,
  }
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
    catalogState.ready = true
    catalogState.configs = [timelineConfig()]
  })

  afterEach(() => {
    useAuthStore.setState({ status: "unauthenticated", user: null })
  })

  it("allows writes for a logged-in user when the timeline workflow is enabled", () => {
    expect(() => assertTimelineWriteAccess()).not.toThrow()
  })

  it("rejects writes when the workflow is disabled or its catalog is still loading", () => {
    catalogState.configs = [timelineConfig(false)]
    expect(() => assertTimelineWriteAccess()).toThrow("WORKFLOW_UNAVAILABLE")

    catalogState.ready = false
    expect(() => assertTimelineWriteAccess()).toThrow("WORKFLOW_UNAVAILABLE")
  })

  it("rejects writes after logout", () => {
    useAuthStore.setState({ status: "unauthenticated", user: null })
    expect(() => assertTimelineWriteAccess()).toThrow("LOGIN_REQUIRED")
  })

  it("recognizes the protected event file independent of path separators and casing", () => {
    expect(isTimelineEventsRelativePath(".zhenguo/timeline-events.json")).toBe(true)
    expect(isTimelineEventsRelativePath("\\.ZHENGUO\\TIMELINE-EVENTS.JSON")).toBe(true)
    expect(isTimelineEventsRelativePath(".zhenguo/timeline-index.json")).toBe(false)
  })
})
