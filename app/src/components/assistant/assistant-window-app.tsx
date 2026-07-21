import { useCallback, useEffect, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import { ensureCaseSubdirs, listDirectory } from "@/commands/fs"
import { AuthGate } from "@/components/auth/auth-gate"
import { LoginDialog } from "@/components/auth/login-dialog"
import {
  ChatPanel,
  type ConversationSidebarLayoutState,
} from "@/components/chat/chat-panel"
import { ToolBudgetDialog } from "@/components/chat/tool-budget-dialog"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import {
  applyAssistantWindowContextState,
  hideAssistantWindowOnClose,
  listenForAssistantWindowContext,
  notifyAssistantMentionStateChanged,
  notifyAssistantWindowReady,
  type AssistantWindowContext,
} from "@/lib/assistant-window"
import { setupAutoSave } from "@/lib/auto-save"
import { loadChatHistory } from "@/lib/persist"
import {
  loadAssistantWindowLayoutState,
  loadLlmConfig,
  queueAssistantWindowLayoutStateSave,
} from "@/lib/project-store"
import {
  normalizeAssistantWindowLayoutState,
  type AssistantWindowLayoutState,
} from "@/lib/assistant-window-layout"
import { useAppStore } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"

function resetAssistantCaseData() {
  useAppStore.getState().setFileTree([])
  useChatStore.getState().reset()
}

export function AssistantWindowApp() {
  const currentCase = useAppStore((state) => state.currentCase)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [windowLayout, setWindowLayout] = useState<AssistantWindowLayoutState | null>(null)
  const contextGeneration = useRef(0)

  const applyContext = useCallback(async (context: AssistantWindowContext) => {
    const generation = contextGeneration.current + 1
    contextGeneration.current = generation
    const { caseChanged } = applyAssistantWindowContextState(context)

    if (!caseChanged) {
      setLoading(false)
      return
    }

    if (!context.currentCase) {
      resetAssistantCaseData()
      setError(null)
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)
    useAppStore.getState().setFileTree([])
    useChatStore.getState().reset()

    try {
      await ensureCaseSubdirs(context.currentCase.path)
      const [tree, savedChat, llmConfig] = await Promise.all([
        listDirectory(context.currentCase.path),
        loadChatHistory(context.currentCase.path),
        loadLlmConfig(),
      ])
      if (contextGeneration.current !== generation) {
        return
      }

      useAppStore.getState().setFileTree(tree)
      if (llmConfig) {
        useAppStore.getState().setLlmConfig(llmConfig)
      }
      useChatStore.getState().setConversations(savedChat.conversations)
      useChatStore.getState().setMessages(savedChat.messages)
      const latestConversation = [...savedChat.conversations]
        .sort((left, right) => right.updatedAt - left.updatedAt)[0]
      if (latestConversation) {
        useChatStore.getState().setActiveConversation(latestConversation.id)
      }
    } catch (loadError) {
      if (contextGeneration.current !== generation) {
        return
      }
      setError(loadError instanceof Error ? loadError.message : String(loadError))
    } finally {
      if (contextGeneration.current === generation) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    let disposed = false
    void loadAssistantWindowLayoutState()
      .then((layout) => {
        if (!disposed) {
          setWindowLayout(layout)
        }
      })
      .catch((layoutError) => {
        console.error("加载助手窗口布局失败:", layoutError)
        if (!disposed) {
          setWindowLayout(normalizeAssistantWindowLayoutState(null))
        }
      })

    return () => {
      disposed = true
    }
  }, [])

  const handleConversationSidebarLayoutChange = useCallback((
    next: ConversationSidebarLayoutState,
  ) => {
    const normalized = normalizeAssistantWindowLayoutState({
      historySidebarWidth: next.width,
      historySidebarCollapsed: next.collapsed,
    })
    setWindowLayout(normalized)
    void queueAssistantWindowLayoutStateSave(normalized).catch((layoutError) => {
      console.error("保存助手窗口布局失败:", layoutError)
    })
  }, [])

  useEffect(() => {
    const stopAutoSave = setupAutoSave()
    let disposed = false
    let unlistenContext: (() => void) | undefined
    let unlistenClose: (() => void) | undefined

    void listenForAssistantWindowContext(applyContext).then((unlisten) => {
      if (disposed) {
        unlisten()
        return
      }
      unlistenContext = unlisten
      return notifyAssistantWindowReady()
    })
    void hideAssistantWindowOnClose().then((unlisten) => {
      if (disposed) {
        unlisten()
        return
      }
      unlistenClose = unlisten
    })

    return () => {
      disposed = true
      unlistenContext?.()
      unlistenClose?.()
      stopAutoSave()
    }
  }, [applyContext])

  useEffect(() => useAppStore.subscribe((state, previous) => {
    if (
      state.chatMentionMultiSelect === previous.chatMentionMultiSelect
      && state.pendingChatMentions === previous.pendingChatMentions
    ) {
      return
    }

    void notifyAssistantMentionStateChanged({
      chatMentionMultiSelect: state.chatMentionMultiSelect,
      pendingChatMentions: state.pendingChatMentions,
    }).catch((mentionStateError) => {
      console.error("同步助手引用状态失败:", mentionStateError)
    })
  }), [])

  return (
    <AuthGate>
      <TooltipProvider delay={300}>
        <div className="flex h-full min-h-0 flex-col bg-app-canvas p-2">
          <main className="min-h-0 flex-1 overflow-hidden rounded-xl border bg-[#FAF9F5]">
            {loading || !windowLayout ? (
              <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                正在同步案件...
              </div>
            ) : error ? (
              <div className="flex h-full items-center justify-center p-6 text-center text-sm text-destructive">
                {error}
              </div>
            ) : currentCase ? (
              <ChatPanel
                conversationSidebarLayout={{
                  width: windowLayout.historySidebarWidth,
                  collapsed: windowLayout.historySidebarCollapsed,
                  onChange: handleConversationSidebarLayoutChange,
                }}
              />
            ) : (
              <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
                请先在主窗口打开案件。
              </div>
            )}
          </main>
        </div>
        <LoginDialog />
        <ToolBudgetDialog />
        <Toaster />
      </TooltipProvider>
    </AuthGate>
  )
}
