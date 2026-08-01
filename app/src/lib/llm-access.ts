import { createAppError, toAppError } from "@/lib/app-error"
import type { WorkflowEntitlementVerification } from "@/lib/workflow-entitlement"
import { useAuthStore } from "@/stores/auth-store"
import {
  useWorkflowEntitlementStore,
  type WorkflowEntitlementStatus,
} from "@/stores/workflow-entitlement-store"

export type LlmAccessDenialReason =
  | "login-required"
  | "membership-required"
  | "pending-verification"
  | "verification-required"

export type LlmAccessDecision =
  | {
      allowed: true
      reason: "verified-membership"
    }
  | {
      allowed: false
      reason: LlmAccessDenialReason
      message: string
      hint: string
      action: "membership" | "refresh" | null
    }

interface LlmAccessSnapshot {
  authStatus: ReturnType<typeof useAuthStore.getState>["status"]
  userId: number | null
  entitlementStatus: WorkflowEntitlementStatus
  lease: WorkflowEntitlementVerification | null
}

function denied(reason: LlmAccessDenialReason): LlmAccessDecision {
  switch (reason) {
    case "login-required":
      return {
        allowed: false,
        reason,
        message: "AI 能力需要登录后使用。",
        hint: "请重新登录后重试。",
        action: null,
      }
    case "membership-required":
      return {
        allowed: false,
        reason,
        message: "当前账号尚未开通猫头鹰会员。",
        hint: "开通猫头鹰会员后即可使用 AI 能力。",
        action: "membership",
      }
    case "pending-verification":
      return {
        allowed: false,
        reason,
        message: "正在验证猫头鹰会员状态，请稍后重试。",
        hint: "验证完成后会自动更新 AI 能力状态。",
        action: null,
      }
    case "verification-required":
      return {
        allowed: false,
        reason,
        message: "猫头鹰会员状态需要联网验证。",
        hint: "请联网刷新账号状态后重试。",
        action: "refresh",
      }
  }
}

function decideLlmAccess(
  snapshot: LlmAccessSnapshot,
  now = Date.now(),
): LlmAccessDecision {
  if (snapshot.authStatus !== "authenticated" || snapshot.userId === null) {
    return denied("login-required")
  }

  const { lease } = snapshot
  if (!lease) {
    return denied(
      snapshot.entitlementStatus === "uninitialized"
        ? "pending-verification"
        : "verification-required",
    )
  }

  if (lease.userId !== snapshot.userId) {
    return denied("verification-required")
  }

  if (lease.status !== "valid" || lease.expiresAtMs <= now) {
    return denied("verification-required")
  }

  if (!lease.isVip) {
    return denied("membership-required")
  }

  return { allowed: true, reason: "verified-membership" }
}

function currentSnapshot(): LlmAccessSnapshot {
  const auth = useAuthStore.getState()
  const entitlement = useWorkflowEntitlementStore.getState()
  return {
    authStatus: auth.status,
    userId: auth.user?.id ?? null,
    entitlementStatus: entitlement.status,
    lease: entitlement.lease,
  }
}

export function getLlmAccessDecision(): LlmAccessDecision {
  return decideLlmAccess(currentSnapshot())
}

export function useLlmAccessDecision(): LlmAccessDecision {
  const authStatus = useAuthStore((state) => state.status)
  const userId = useAuthStore((state) => state.user?.id ?? null)
  const entitlementStatus = useWorkflowEntitlementStore((state) => state.status)
  const lease = useWorkflowEntitlementStore((state) => state.lease)

  return decideLlmAccess({
    authStatus,
    userId,
    entitlementStatus,
    lease,
  })
}

export function createLlmAccessError(
  decision: Exclude<LlmAccessDecision, { allowed: true }>,
): Error {
  return createAppError("MEMBERSHIP_REQUIRED", decision.message, {
    title: decision.reason === "membership-required"
      ? "需要猫头鹰会员"
      : decision.reason === "login-required"
        ? "需要登录"
        : "猫头鹰会员状态待验证",
    hint: decision.hint,
  })
}

export function normalizeLlmAccessError(error: unknown): Error | null {
  const appError = toAppError(error)
  if (appError.code !== "MEMBERSHIP_REQUIRED") {
    return null
  }

  return createAppError("MEMBERSHIP_REQUIRED", appError.detail, {
    title: appError.title,
    hint: appError.hint ?? "开通猫头鹰会员后即可使用 AI 能力。",
    cause: error,
  })
}

export function isLlmAccessError(error: unknown): boolean {
  return toAppError(error).code === "MEMBERSHIP_REQUIRED"
}

export function assertLlmAccess(): void {
  const decision = getLlmAccessDecision()
  if (decision.allowed) {
    return
  }
  throw createLlmAccessError(decision)
}
