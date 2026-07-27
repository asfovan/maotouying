import { useCallback } from "react"
import { normalizeWorkspaceCasePath } from "@/lib/workspace-session"
import { useAppStore } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"
import { showToast } from "@/stores/toast-store"

export type NewAssistantConversationDecision =
  | { action: "execute" }
  | { action: "reject"; message: string }

export function decideNewAssistantConversation(params: {
  historyReady: boolean
  isStreaming: boolean
}): NewAssistantConversationDecision {
  if (!params.historyReady) {
    return {
      action: "reject",
      message: "当前案件的聊天历史尚未加载完成，请稍后重试。",
    }
  }

  if (params.isStreaming) {
    return {
      action: "reject",
      message: "请等待当前回复完成后再新建对话。",
    }
  }

  return { action: "execute" }
}

export function useAssistantConversationStarter() {
  const currentCase = useAppStore((state) => state.currentCase)
  const openWorkspaceView = useAppStore((state) => state.openWorkspaceView)
  const persistenceCasePath = useChatStore((state) => state.persistenceCasePath)
  const persistenceReady = useChatStore((state) => state.persistenceReady)
  const isStreaming = useChatStore((state) => state.isStreaming)
  const startNewConversation = useChatStore((state) => state.startNewConversation)

  const historyReady = Boolean(
    currentCase
    && persistenceReady
    && persistenceCasePath
    && normalizeWorkspaceCasePath(currentCase.path)
      === normalizeWorkspaceCasePath(persistenceCasePath),
  )

  const startAssistantConversation = useCallback(() => {
    if (!openWorkspaceView("assistant")) {
      return false
    }

    const decision = decideNewAssistantConversation({ historyReady, isStreaming })
    if (decision.action === "reject") {
      showToast(decision.message, "warning")
      return false
    }

    startNewConversation()
    return true
  }, [historyReady, isStreaming, openWorkspaceView, startNewConversation])

  return { historyReady, startAssistantConversation }
}
