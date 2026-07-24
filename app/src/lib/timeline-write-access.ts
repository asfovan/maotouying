import { createAppError } from "@/lib/app-error"
import { decideWorkflowAccess, type WorkflowAccessDecision } from "@/lib/workflow-entitlement"
import { useWorkflowEntitlementStore } from "@/stores/workflow-entitlement-store"

export const TIMELINE_WORKFLOW_KEY = "timeline"

export type TimelineWriteAccessDecision =
  | { allowed: true }
  | {
      allowed: false
      reason: Exclude<WorkflowAccessDecision, { allowed: true }>["reason"] | "vip-required"
      message: string
    }

export function decideTimelineWriteAccess(): TimelineWriteAccessDecision {
  const lease = useWorkflowEntitlementStore.getState().lease
  const workflowDecision = decideWorkflowAccess(lease, TIMELINE_WORKFLOW_KEY)

  if (!workflowDecision.allowed) {
    return workflowDecision
  }

  if (
    !lease
    || lease.status !== "valid"
    || lease.expiresAtMs <= Date.now()
    || !lease.isVip
    || !lease.allowedWorkflows.includes(TIMELINE_WORKFLOW_KEY)
  ) {
    return {
      allowed: false,
      reason: "vip-required",
      message: "VIP 会员可生成或修改案件时间线。",
    }
  }

  return { allowed: true }
}

export function canWriteTimelineEvents(): boolean {
  return decideTimelineWriteAccess().allowed
}

export function assertTimelineWriteAccess(): void {
  const decision = decideTimelineWriteAccess()
  if (decision.allowed) {
    return
  }

  throw createAppError(
    "PERMISSION_DENIED",
    decision.message,
    { hint: "已有时间线仍可查看；开通或恢复 VIP 后可继续生成和修改。" },
  )
}
