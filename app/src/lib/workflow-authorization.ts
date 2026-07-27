import { createAppError } from "@/lib/app-error"
import {
  getActiveWorkflowRunPermit,
  issueWorkflowRunPermit,
  revokeWorkflowRunPermit,
  type WorkflowRunPermit,
} from "@/lib/workflow-run-permit-registry"
import { useAuthStore } from "@/stores/auth-store"
import {
  useWorkflowEntitlementStore,
  type WorkflowEntitlementStatus,
} from "@/stores/workflow-entitlement-store"
import type { WorkflowEntitlementVerification } from "@/lib/workflow-entitlement"

export type { WorkflowRunPermit } from "@/lib/workflow-run-permit-registry"

export type WorkflowCapability = "view" | "prepare" | "execute" | "mutate" | "export"

export type WorkflowActionDenialReason =
  | "login-required"
  | "disabled"
  | "vip-required"
  | "verification-required"
  | "pending-verification"

export type WorkflowActionDecision =
  | {
      allowed: true
      reason: "local-data" | "lease" | "free-lease"
    }
  | {
      allowed: false
      reason: WorkflowActionDenialReason
      message: string
      hint: string
    }

interface WorkflowAuthorizationSnapshot {
  authStatus: ReturnType<typeof useAuthStore.getState>["status"]
  userId: number | null
  entitlementStatus: WorkflowEntitlementStatus
  lease: WorkflowEntitlementVerification | null
}

const VIP_WORKFLOWS = new Set([
  "contract_review",
  "evidence_book",
  "timeline",
])

const WORKFLOW_TITLES: Record<string, string> = {
  contract_review: "合同审查",
  evidence_book: "证据册",
  timeline: "时间线",
  document_desensitization: "文档脱敏",
}

function currentSnapshot(): WorkflowAuthorizationSnapshot {
  const auth = useAuthStore.getState()
  const entitlement = useWorkflowEntitlementStore.getState()
  return {
    authStatus: auth.status,
    userId: auth.user?.id ?? null,
    entitlementStatus: entitlement.status,
    lease: entitlement.lease,
  }
}

function workflowTitle(workflowKey: string): string {
  return WORKFLOW_TITLES[workflowKey] ?? "该工作流"
}

function denied(
  reason: WorkflowActionDenialReason,
  workflowKey: string,
): WorkflowActionDecision {
  const title = workflowTitle(workflowKey)
  switch (reason) {
    case "login-required":
      return {
        allowed: false,
        reason,
        message: `${title}需要登录后使用。`,
        hint: "登录后可查看既有本地数据，并按账号授权开始新任务。",
      }
    case "disabled":
      return {
        allowed: false,
        reason,
        message: `${title}当前已停用，不能开始新的处理或结构化修改。`,
        hint: "已有数据仍可查看、预览、保存和导出。",
      }
    case "vip-required":
      return {
        allowed: false,
        reason,
        message: `当前账号尚未开通${title}所需的 VIP 权限。`,
        hint: "已有数据仍可查看和导出；开通 VIP 后可新建、重试或修改。",
      }
    case "verification-required":
      return {
        allowed: false,
        reason,
        message: `${title}授权需要联网验证。`,
        hint: "已有数据仍可查看和导出；完成验证后可开始新任务。",
      }
    case "pending-verification":
      return {
        allowed: false,
        reason,
        message: `正在验证${title}授权，请稍后重试。`,
        hint: "验证期间已有数据仍可查看和导出。",
      }
  }
}

function decideWorkflowAction(
  workflowKey: string,
  capability: WorkflowCapability,
  snapshot: WorkflowAuthorizationSnapshot,
): WorkflowActionDecision {
  if (snapshot.authStatus !== "authenticated" || snapshot.userId === null) {
    return denied("login-required", workflowKey)
  }

  if (capability === "view" || capability === "prepare" || capability === "export") {
    return { allowed: true, reason: "local-data" }
  }

  const { lease } = snapshot
  if (!lease) {
    return denied(
      snapshot.entitlementStatus === "uninitialized"
        ? "pending-verification"
        : "verification-required",
      workflowKey,
    )
  }

  if (lease.userId !== snapshot.userId) {
    return denied("verification-required", workflowKey)
  }

  if (!lease.enabledWorkflows.includes(workflowKey)) {
    return denied("disabled", workflowKey)
  }

  const expired = lease.status === "expired" || lease.expiresAtMs <= Date.now()
  if (VIP_WORKFLOWS.has(workflowKey)) {
    if (expired) {
      return denied("verification-required", workflowKey)
    }
    if (lease.allowedWorkflows.includes(workflowKey)) {
      return { allowed: true, reason: "lease" }
    }
    return denied("vip-required", workflowKey)
  }

  if (expired) return denied("verification-required", workflowKey)

  if (lease.allowedWorkflows.includes(workflowKey)) {
    return { allowed: true, reason: "lease" }
  }
  if (lease.freeWorkflows.includes(workflowKey)) {
    return { allowed: true, reason: "free-lease" }
  }

  return denied("vip-required", workflowKey)
}

export function getWorkflowActionDecision(
  workflowKey: string,
  capability: WorkflowCapability,
): WorkflowActionDecision {
  return decideWorkflowAction(workflowKey, capability, currentSnapshot())
}

export function useWorkflowActionDecision(
  workflowKey: string,
  capability: WorkflowCapability,
): WorkflowActionDecision {
  const authStatus = useAuthStore((state) => state.status)
  const userId = useAuthStore((state) => state.user?.id ?? null)
  const entitlementStatus = useWorkflowEntitlementStore((state) => state.status)
  const lease = useWorkflowEntitlementStore((state) => state.lease)

  return decideWorkflowAction(workflowKey, capability, {
    authStatus,
    userId,
    entitlementStatus,
    lease,
  })
}

export function assertWorkflowAction(
  workflowKey: string,
  capability: WorkflowCapability,
): void {
  const decision = getWorkflowActionDecision(workflowKey, capability)
  if (decision.allowed) {
    return
  }

  throw createAppError("PERMISSION_DENIED", decision.message, {
    title: "工作流不可用",
    hint: decision.hint,
  })
}

export function beginWorkflowRun(workflowKey: string): WorkflowRunPermit {
  assertWorkflowAction(workflowKey, "execute")
  const auth = useAuthStore.getState()
  if (auth.status !== "authenticated" || !auth.user) {
    throw createAppError("PERMISSION_DENIED", "当前账号状态无法签发工作流运行许可。", {
      title: "工作流不可用",
      hint: "请重新登录并完成工作流授权验证。",
    })
  }

  return issueWorkflowRunPermit(workflowKey, auth.user.id)
}

export function assertWorkflowRunPermit(
  permit: WorkflowRunPermit,
  workflowKey: string,
): void {
  const active = getActiveWorkflowRunPermit(permit)
  const auth = useAuthStore.getState()
  if (
    !active
    || active.workflowKey !== workflowKey
    || auth.status !== "authenticated"
    || !auth.user
    || active.userId !== auth.user.id
  ) {
    throw createAppError("PERMISSION_DENIED", "当前工作流运行许可已失效。", {
      title: "任务已停止",
      hint: "退出登录、切换账号、主动取消或应用重启后，需要重新发起任务。",
    })
  }
}

export function isWorkflowRunPermitActive(
  permit: WorkflowRunPermit,
  workflowKey = permit.workflowKey,
): boolean {
  try {
    assertWorkflowRunPermit(permit, workflowKey)
    return true
  } catch {
    return false
  }
}

export function finishWorkflowRun(permit: WorkflowRunPermit): void {
  revokeWorkflowRunPermit(permit)
}

export function bindWorkflowRunPermitToAbortSignal(
  permit: WorkflowRunPermit,
  signal: AbortSignal,
): () => void {
  const revoke = () => finishWorkflowRun(permit)
  if (signal.aborted) {
    revoke()
    return () => {}
  }

  signal.addEventListener("abort", revoke, { once: true })
  return () => signal.removeEventListener("abort", revoke)
}
