import { normalizePath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { useAuthStore } from "@/stores/auth-store"
import type { AiToolContext } from "@/lib/ai-tools/context"
import type { MemoryScope, MemoryTarget } from "@/types/memory"

export interface MemoryToolScopeSnapshot {
  userId: number | null
  authGeneration: number
  casePath: string
}

export function captureMemoryToolScope(ctx: AiToolContext): MemoryToolScopeSnapshot {
  const auth = useAuthStore.getState()
  const currentCasePath = useAppStore.getState().currentCase?.path
  const expectedCasePath = normalizePath(ctx.casePath)
  if (!currentCasePath || normalizePath(currentCasePath) !== expectedCasePath) {
    throw new Error("MEMORY_SCOPE_CHANGED: 当前案件已切换。")
  }
  if (ctx.authGeneration !== undefined && auth.generation !== ctx.authGeneration) {
    throw new Error("MEMORY_SCOPE_CHANGED: 登录账号已切换。")
  }
  if (ctx.userId !== undefined && (auth.user?.id ?? null) !== ctx.userId) {
    throw new Error("MEMORY_SCOPE_CHANGED: 登录账号已切换。")
  }
  return {
    userId: auth.user?.id ?? null,
    authGeneration: auth.generation,
    casePath: expectedCasePath,
  }
}

export function assertMemoryToolScope(snapshot: MemoryToolScopeSnapshot): void {
  const auth = useAuthStore.getState()
  const casePath = useAppStore.getState().currentCase?.path
  if (
    auth.generation !== snapshot.authGeneration
    || (auth.user?.id ?? null) !== snapshot.userId
    || !casePath
    || normalizePath(casePath) !== snapshot.casePath
  ) {
    throw new Error("MEMORY_SCOPE_CHANGED: 旧记忆请求已丢弃。")
  }
}

export function memoryTargetForScope(
  scope: MemoryScope,
  snapshot: MemoryToolScopeSnapshot,
): MemoryTarget {
  if (scope === "global") {
    if (snapshot.userId === null) throw new Error("全局记忆需要先登录账号。")
    return { scope, userId: snapshot.userId }
  }
  return { scope, casePath: snapshot.casePath }
}
