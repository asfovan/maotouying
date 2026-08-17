import { createAppError } from "@/lib/app-error"
import { useAuthStore } from "@/stores/auth-store"

export type LlmAccessDecision =
  | {
      allowed: true
      reason: "authenticated"
    }
  | {
      allowed: false
      reason: "login-required"
      message: string
      hint: string
    }

function decideLlmAccess(
  status: ReturnType<typeof useAuthStore.getState>["status"],
  userId: number | null,
): LlmAccessDecision {
  if (status === "authenticated" && userId !== null) {
    return { allowed: true, reason: "authenticated" }
  }
  return {
    allowed: false,
    reason: "login-required",
    message: "AI 能力需要登录后使用。",
    hint: "请重新登录后重试。",
  }
}

export function getLlmAccessDecision(): LlmAccessDecision {
  const auth = useAuthStore.getState()
  return decideLlmAccess(auth.status, auth.user?.id ?? null)
}

export function useLlmAccessDecision(): LlmAccessDecision {
  const status = useAuthStore((state) => state.status)
  const userId = useAuthStore((state) => state.user?.id ?? null)
  return decideLlmAccess(status, userId)
}

export function assertLlmAccess(): void {
  const decision = getLlmAccessDecision()
  if (decision.allowed) return
  throw createAppError("LOGIN_REQUIRED", decision.message, {
    hint: decision.hint,
  })
}
