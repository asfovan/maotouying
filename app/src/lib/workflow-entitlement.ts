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
