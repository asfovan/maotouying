import type { RenderedSkillExecution } from "@/lib/skill-runner"
import type { SendMessageOptions } from "@/lib/use-chat-send"
import { normalizeWorkspaceCasePath } from "@/lib/workspace-session"
import { useAppStore } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"
import { showErrorToast, showToast } from "@/stores/toast-store"

export type AssistantSkillRunDecision =
  | { action: "execute" }
  | { action: "reject"; message: string }

export type AssistantSkillMessageSender = (
  text: string,
  options?: SendMessageOptions,
) => Promise<void>

export function decideAssistantSkillRun(params: {
  requestCasePath: string
  currentCasePath: string | null
  persistenceCasePath: string | null
  persistenceReady: boolean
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

  if (
    !params.persistenceReady
    || !params.persistenceCasePath
    || normalizeWorkspaceCasePath(params.persistenceCasePath)
      !== normalizeWorkspaceCasePath(params.requestCasePath)
  ) {
    return {
      action: "reject",
      message: "当前案件的聊天历史尚未加载完成，请稍后重试。",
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

export function startAssistantSkillInMainWorkspace(params: {
  requestCasePath: string
  execution: RenderedSkillExecution
  sendMessage: AssistantSkillMessageSender
}): boolean {
  const appState = useAppStore.getState()
  const chatState = useChatStore.getState()
  const decision = decideAssistantSkillRun({
    requestCasePath: params.requestCasePath,
    currentCasePath: appState.currentCase?.path ?? null,
    persistenceCasePath: chatState.persistenceCasePath,
    persistenceReady: chatState.persistenceReady,
    isStreaming: chatState.isStreaming,
  })
  if (decision.action === "reject") {
    showToast(decision.message, "warning")
    return false
  }

  if (!appState.openWorkspaceView("assistant")) {
    return false
  }

  const conversationId = chatState.createConversation()
  chatState.renameConversation(conversationId, params.execution.conversationTitle)
  appState.setSelectedFile(params.execution.mentionedFiles[0]?.path ?? null)

  void params.sendMessage(params.execution.userMessage, {
    displayContent: params.execution.displayContent,
    mentionedFiles: params.execution.mentionedFiles,
    skillMeta: params.execution.skillMeta,
    systemAddon: params.execution.systemAddon,
  }).catch((error) => {
    showErrorToast(error, { operation: "运行技能" })
  })
  return true
}
