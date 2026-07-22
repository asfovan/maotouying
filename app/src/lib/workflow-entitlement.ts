import { invoke } from "@tauri-apps/api/core"
import {
  deleteCredential,
  getCredential,
  setCredential,
} from "@/lib/secure-credential-store"

export const WORKFLOW_ENTITLEMENT_CREDENTIAL_KEY = "auth.workflow_entitlement"
export const WORKFLOW_ENTITLEMENT_REFRESH_WINDOW_MS = 15 * 60 * 1000

export type WorkflowEntitlementVerification = {
  status: "valid" | "expired"
  kid: string
  userId: number
  product: string
  isVip: boolean
  vipExpiresAt: string | null
  enabledWorkflows: string[]
  allowedWorkflows: string[]
  freeWorkflows: string[]
  issuedAtMs: number
  notBeforeMs: number
  expiresAtMs: number
}

export type WorkflowAccessDecision =
  | { allowed: true; reason: "lease" | "free-after-expiry" }
  | {
      allowed: false
      reason: "disabled" | "vip-required" | "verification-required" | "pending-verification"
      message: string
    }

export async function verifyWorkflowEntitlement(
  token: string,
  userId: number,
): Promise<WorkflowEntitlementVerification> {
  return invoke<WorkflowEntitlementVerification>("verify_workflow_entitlement", {
    token,
    expectedUserId: userId,
  })
}

export async function loadWorkflowEntitlement(
  userId: number,
): Promise<WorkflowEntitlementVerification | null> {
  const token = await getCredential(WORKFLOW_ENTITLEMENT_CREDENTIAL_KEY)
  if (!token) {
    return null
  }

  try {
    return await verifyWorkflowEntitlement(token, userId)
  } catch (error) {
    await deleteCredential(WORKFLOW_ENTITLEMENT_CREDENTIAL_KEY)
    throw error
  }
}

export async function storeWorkflowEntitlement(
  token: string,
  userId: number,
): Promise<WorkflowEntitlementVerification> {
  const verification = await verifyWorkflowEntitlement(token, userId)
  if (verification.status !== "valid") {
    throw new Error("WORKFLOW_ENTITLEMENT_EXPIRED: 服务器返回的授权租约已过期")
  }
  await setCredential(WORKFLOW_ENTITLEMENT_CREDENTIAL_KEY, token)
  return verification
}

export function clearWorkflowEntitlement(): Promise<void> {
  return deleteCredential(WORKFLOW_ENTITLEMENT_CREDENTIAL_KEY)
}

export function isWorkflowEntitlementExpiring(
  lease: WorkflowEntitlementVerification | null,
  now = Date.now(),
): boolean {
  return Boolean(
    lease
    && lease.status === "valid"
    && lease.expiresAtMs - now <= WORKFLOW_ENTITLEMENT_REFRESH_WINDOW_MS,
  )
}

export function decideWorkflowAccess(
  lease: WorkflowEntitlementVerification | null,
  workflowKey: string,
  now = Date.now(),
): WorkflowAccessDecision {
  if (!lease) {
    return {
      allowed: false,
      reason: "pending-verification",
      message: "会员状态尚未完成验证，请稍后重试。",
    }
  }

  if (!lease.enabledWorkflows.includes(workflowKey)) {
    return {
      allowed: false,
      reason: "disabled",
      message: "该工作流当前已停用。",
    }
  }

  const expired = lease.status === "expired" || lease.expiresAtMs <= now
  if (!expired && lease.allowedWorkflows.includes(workflowKey)) {
    return { allowed: true, reason: "lease" }
  }

  if (expired && lease.freeWorkflows.includes(workflowKey)) {
    return { allowed: true, reason: "free-after-expiry" }
  }

  if (expired) {
    return {
      allowed: false,
      reason: "verification-required",
      message: "会员状态需要联网验证。",
    }
  }

  return {
    allowed: false,
    reason: "vip-required",
    message: "当前账号尚未开通该 VIP 工作流。",
  }
}
