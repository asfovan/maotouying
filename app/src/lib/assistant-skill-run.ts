import { normalizeWorkspaceCasePath } from "@/lib/workspace-session"

export type AssistantSkillRunDecision =
  | { action: "execute" }
  | { action: "buffer" }
  | { action: "reject"; message: string }

export function decideAssistantSkillRun(params: {
  requestCasePath: string
  currentCasePath: string | null
  loading: boolean
  hasPendingRequest: boolean
  loadError: string | null
  isStreaming: boolean
}): AssistantSkillRunDecision {
  if (
    !params.currentCasePath
    || normalizeWorkspaceCasePath(params.currentCasePath)
      !== normalizeWorkspaceCasePath(params.requestCasePath)
  ) {
    return {
      action: "reject",
      message: "技能请求所属案件与助手当前案件不一致，请重试。",
    }
  }

  if (params.loading) {
    return params.hasPendingRequest
      ? {
          action: "reject",
          message: "助手正在加载案件，已有一个技能请求等待处理。",
        }
      : { action: "buffer" }
  }

  if (params.loadError) {
    return {
      action: "reject",
      message: "助手未能加载当前案件，请先解决加载错误。",
    }
  }

  if (params.isStreaming) {
    return {
      action: "reject",
      message: "AI 助手正在生成回复，请等待完成或手动停止后再运行技能。",
    }
  }

  return { action: "execute" }
}
