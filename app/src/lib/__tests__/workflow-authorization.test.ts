import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { WorkflowConfig } from "@/lib/api/workflows"
import {
  assertWorkflowRunPermit,
  beginWorkflowRun,
  bindWorkflowRunPermitToAbortSignal,
  finishWorkflowRun,
  getWorkflowActionDecision,
} from "@/lib/workflow-authorization"
import { invalidateWorkflowRunPermits } from "@/lib/workflow-run-permit-registry"
import { useAuthStore } from "@/stores/auth-store"

const catalogState = vi.hoisted(() => ({
  configs: [] as WorkflowConfig[],
  ready: true,
  error: null as string | null,
}))

vi.mock("@/hooks/use-workflow-configs", () => ({
  getWorkflowCatalogAuthorizationSnapshot: () => ({
    data: catalogState.configs,
    authorizationReady: catalogState.ready,
    error: catalogState.error,
  }),
  useWorkflowConfigs: () => ({
    data: catalogState.configs,
    authorizationReady: catalogState.ready,
    error: catalogState.error,
  }),
}))

const USER_ID = 1

function config(key: string, enabled = true): WorkflowConfig {
  return {
    key,
    triggerable_in_chat: true,
    official: true,
    sort_order: 10,
    enabled,
  }
}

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

describe("workflow authorization", () => {
  beforeEach(() => {
    invalidateWorkflowRunPermits()
    setAuthenticatedUser()
    catalogState.ready = true
    catalogState.error = null
    catalogState.configs = [
      config("contract_review"),
      config("evidence_book"),
      config("timeline"),
      config("document_desensitization"),
    ]
  })

  afterEach(() => {
    invalidateWorkflowRunPermits()
    useAuthStore.setState({ status: "unauthenticated", user: null })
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

  it("waits for the catalog before starting new execution", () => {
    catalogState.ready = false
    expect(getWorkflowActionDecision("timeline", "execute")).toMatchObject({
      allowed: false,
      reason: "catalog-loading",
    })
    expect(getWorkflowActionDecision("timeline", "view")).toEqual({
      allowed: true,
      reason: "local-data",
    })
  })

  it("separates a failed catalog fetch from a catalog that is still loading", () => {
    // 离线首启没有本地缓存时，"正在加载" 会一直转圈却永远不会好，
    // 必须换成"拿不到目录、请检查网络"的说法。
    catalogState.ready = false
    catalogState.error = "网络连接失败"
    expect(getWorkflowActionDecision("timeline", "execute")).toMatchObject({
      allowed: false,
      reason: "catalog-unavailable",
    })
    expect(getWorkflowActionDecision("timeline", "export")).toEqual({
      allowed: true,
      reason: "local-data",
    })
  })

  it("uses the catalog enabled flag as the execution authority", () => {
    expect(getWorkflowActionDecision("timeline", "execute")).toEqual({
      allowed: true,
      reason: "catalog",
    })
    expect(getWorkflowActionDecision("timeline", "mutate")).toEqual({
      allowed: true,
      reason: "catalog",
    })

    catalogState.configs = [config("timeline", false)]
    expect(getWorkflowActionDecision("timeline", "execute")).toMatchObject({
      allowed: false,
      reason: "disabled",
    })
    expect(getWorkflowActionDecision("unknown", "execute")).toMatchObject({
      allowed: false,
      reason: "disabled",
    })
  })

  it("lets an issued run finish after the catalog changes but rejects a new run", () => {
    const permit = beginWorkflowRun("timeline")
    expect(() => assertWorkflowRunPermit(permit, "contract_review")).toThrow(
      "WORKFLOW_UNAVAILABLE",
    )

    catalogState.configs = [config("timeline", false)]
    expect(() => assertWorkflowRunPermit(permit, "timeline")).not.toThrow()
    expect(() => beginWorkflowRun("timeline")).toThrow("WORKFLOW_UNAVAILABLE")

    finishWorkflowRun(permit)
    expect(() => assertWorkflowRunPermit(permit, "timeline")).toThrow("WORKFLOW_UNAVAILABLE")
  })

  it("revokes run permits on cancellation, logout, user switch, and app restart", () => {
    const cancelledPermit = beginWorkflowRun("evidence_book")
    const controller = new AbortController()
    const unbind = bindWorkflowRunPermitToAbortSignal(cancelledPermit, controller.signal)
    controller.abort()
    expect(() => assertWorkflowRunPermit(cancelledPermit, "evidence_book")).toThrow(
      "WORKFLOW_UNAVAILABLE",
    )
    unbind()

    const logoutPermit = beginWorkflowRun("evidence_book")
    useAuthStore.setState({ status: "unauthenticated", user: null })
    expect(() => assertWorkflowRunPermit(logoutPermit, "evidence_book")).toThrow(
      "WORKFLOW_UNAVAILABLE",
    )

    setAuthenticatedUser()
    const switchedPermit = beginWorkflowRun("evidence_book")
    setAuthenticatedUser(USER_ID + 1)
    expect(() => assertWorkflowRunPermit(switchedPermit, "evidence_book")).toThrow(
      "WORKFLOW_UNAVAILABLE",
    )

    setAuthenticatedUser()
    const restartPermit = beginWorkflowRun("evidence_book")
    invalidateWorkflowRunPermits()
    expect(() => assertWorkflowRunPermit(restartPermit, "evidence_book")).toThrow(
      "WORKFLOW_UNAVAILABLE",
    )
  })
})
