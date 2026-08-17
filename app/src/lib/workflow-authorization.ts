import { createAppError } from "@/lib/app-error"
import {
  getWorkflowCatalogAuthorizationSnapshot,
  useWorkflowConfigs,
} from "@/hooks/use-workflow-configs"
import type { WorkflowConfig } from "@/lib/api/workflows"
import {
  getActiveWorkflowRunPermit,
  issueWorkflowRunPermit,
  revokeWorkflowRunPermit,
  type WorkflowRunPermit,
} from "@/lib/workflow-run-permit-registry"
import { useAuthStore } from "@/stores/auth-store"

export type { WorkflowRunPermit } from "@/lib/workflow-run-permit-registry"

export type WorkflowCapability = "view" | "prepare" | "execute" | "mutate" | "export"

export type WorkflowActionDenialReason =
  | "login-required"
  | "disabled"
  | "catalog-loading"
  | "catalog-unavailable"

export type WorkflowActionDecision =
  | {
      allowed: true
      reason: "local-data" | "catalog"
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
  configs: WorkflowConfig[]
  catalogReady: boolean
  catalogError: string | null
}

const WORKFLOW_TITLES: Record<string, string> = {
  contract_review: "合同审查",
  evidence_book: "证据册",
  timeline: "时间线",
  document_desensitization: "文档脱敏",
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
        hint: "请重新登录后重试。",
      }
    case "disabled":
      return {
        allowed: false,
        reason,
        message: `${title}当前已停用，不能开始新的处理或结构化修改。`,
        hint: "已有数据仍可查看、预览、保存和导出。",
      }
    case "catalog-loading":
      return {
        allowed: false,
        reason,
        message: `正在加载${title}可用状态，请稍后重试。`,
        hint: "已有数据仍可查看和导出。",
      }
    case "catalog-unavailable":
      return {
        allowed: false,
        reason,
        message: `无法获取${title}的可用状态，暂时不能开始新任务。`,
        hint: "请检查网络后重试；已有数据仍可查看、预览、保存和导出。",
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

  if (!snapshot.catalogReady) {
    // 首次拉取还没回来是"加载中"，已经失败过则是拿不到目录（多半离线），
    // 两者给用户的下一步完全不同，不能共用一句"请稍后重试"。
    return denied(
      snapshot.catalogError ? "catalog-unavailable" : "catalog-loading",
      workflowKey,
    )
  }

  const config = snapshot.configs.find((item) => item.key === workflowKey)
  if (!config || !config.enabled) {
    return denied("disabled", workflowKey)
  }

  return { allowed: true, reason: "catalog" }
}

function currentSnapshot(): WorkflowAuthorizationSnapshot {
  const auth = useAuthStore.getState()
  const catalog = getWorkflowCatalogAuthorizationSnapshot()
  return {
    authStatus: auth.status,
    userId: auth.user?.id ?? null,
    configs: catalog.data,
    catalogReady: catalog.authorizationReady,
    catalogError: catalog.error,
  }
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
  const catalog = useWorkflowConfigs()
  return decideWorkflowAction(workflowKey, capability, {
    authStatus,
    userId,
    configs: catalog.data,
    catalogReady: catalog.authorizationReady,
    catalogError: catalog.error,
  })
}

export function useWorkflowActionDecisions<Key extends string>(
  workflowKeys: readonly Key[],
  capability: WorkflowCapability,
): Record<Key, WorkflowActionDecision> {
  const authStatus = useAuthStore((state) => state.status)
  const userId = useAuthStore((state) => state.user?.id ?? null)
  const catalog = useWorkflowConfigs()
  const snapshot = {
    authStatus,
    userId,
    configs: catalog.data,
    catalogReady: catalog.authorizationReady,
    catalogError: catalog.error,
  }
  return Object.fromEntries(
    workflowKeys.map((key) => [key, decideWorkflowAction(key, capability, snapshot)]),
  ) as Record<Key, WorkflowActionDecision>
}

export function assertWorkflowAction(
  workflowKey: string,
  capability: WorkflowCapability,
): void {
  const decision = getWorkflowActionDecision(workflowKey, capability)
  if (decision.allowed) return
  throw createAppError(
    decision.reason === "login-required" ? "LOGIN_REQUIRED" : "WORKFLOW_UNAVAILABLE",
    decision.message,
    { hint: decision.hint },
  )
}

export function beginWorkflowRun(workflowKey: string): WorkflowRunPermit {
  assertWorkflowAction(workflowKey, "execute")
  const auth = useAuthStore.getState()
  if (auth.status !== "authenticated" || !auth.user) {
    throw createAppError("LOGIN_REQUIRED", "当前账号状态无法签发工作流运行许可。", {
      hint: "请重新登录后发起任务。",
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
    throw createAppError("WORKFLOW_UNAVAILABLE", "当前工作流运行许可已失效。", {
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
