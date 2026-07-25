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
  applyAssistantChatSnapshot,
  dockAssistantWindowToMain,
  hideAssistantWindowOnClose,
  listenForAssistantSkillRun,
  listenForAssistantWindowContext,
  notifyAssistantSkillRunResult,
  notifyAssistantMentionStateChanged,
  notifyAssistantWindowReady,
  type AssistantSkillRunRequest,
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
import { useChatSend } from "@/lib/use-chat-send"
import { decideAssistantSkillRun } from "@/lib/assistant-skill-run"

function resetAssistantCaseData() {
  useAppStore.getState().setFileTree([])
  useChatStore.getState().reset()
}

export function AssistantWindowApp() {
  const { sendMessage } = useChatSend()
  const currentCase = useAppStore((state) => state.currentCase)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [windowLayout, setWindowLayout] = useState<AssistantWindowLayoutState | null>(null)
  const contextGeneration = useRef(0)
  const loadingRef = useRef(true)
  const errorRef = useRef<string | null>(null)
  const pendingSkillRun = useRef<AssistantSkillRunRequest | null>(null)

  const updateLoading = useCallback((next: boolean) => {
    loadingRef.current = next
    setLoading(next)
  }, [])

  const updateError = useCallback((next: string | null) => {
    errorRef.current = next
    setError(next)
  }, [])

  const rejectSkillRun = useCallback((requestId: string, message: string) => {
    void notifyAssistantSkillRunResult({
      requestId,
      status: "rejected",
      message,
    })
  }, [])

  const executeSkillRun = useCallback((request: AssistantSkillRunRequest) => {
    const appState = useAppStore.getState()
    const activeCase = appState.currentCase
    const decision = decideAssistantSkillRun({
      requestCasePath: request.casePath,
      currentCasePath: activeCase?.path ?? null,
      loading: false,
      hasPendingRequest: false,
      loadError: errorRef.current,
      isStreaming: useChatStore.getState().isStreaming,
    })
    if (decision.action !== "execute") {
      rejectSkillRun(
        request.requestId,
        decision.action === "reject" ? decision.message : "助手仍在加载案件，请稍后重试。",
      )
      return
    }

    const chatState = useChatStore.getState()
    const conversationId = chatState.createConversation()
    chatState.renameConversation(conversationId, request.execution.conversationTitle)
    appState.setSelectedFile(request.execution.mentionedFiles[0]?.path ?? null)

    const sending = sendMessage(request.execution.userMessage, {
      displayContent: request.execution.displayContent,
      mentionedFiles: request.execution.mentionedFiles,
      skillMeta: request.execution.skillMeta,
      systemAddon: request.execution.systemAddon,
    })
    void notifyAssistantSkillRunResult({
      requestId: request.requestId,
      status: "accepted",
    })
    void sending.catch((sendError) => {
      console.error("运行技能失败:", sendError)
    })
  }, [rejectSkillRun, sendMessage])

  const handleSkillRun = useCallback((request: AssistantSkillRunRequest) => {
    const activeCase = useAppStore.getState().currentCase
    const decision = decideAssistantSkillRun({
      requestCasePath: request.casePath,
      currentCasePath: activeCase?.path ?? null,
      loading: loadingRef.current,
      hasPendingRequest: pendingSkillRun.current !== null,
      loadError: errorRef.current,
      isStreaming: useChatStore.getState().isStreaming,
    })
    if (decision.action === "buffer") {
      pendingSkillRun.current = request
      return
    }
    if (decision.action === "reject") {
      rejectSkillRun(request.requestId, decision.message)
      return
    }

    executeSkillRun(request)
  }, [executeSkillRun, rejectSkillRun])

  const applyContext = useCallback(async (context: AssistantWindowContext) => {
    const generation = contextGeneration.current + 1
    contextGeneration.current = generation
    const { caseChanged } = applyAssistantWindowContextState(context)

    if (!caseChanged) {
      if (context.chatSnapshot && !useChatStore.getState().isStreaming) {
        applyAssistantChatSnapshot(context.chatSnapshot)
      }
      if (!context.currentCase) {
        updateLoading(false)
      }
      return
    }

    if (!context.currentCase) {
      resetAssistantCaseData()
      updateError(null)
      updateLoading(false)
      return
    }

    updateLoading(true)
    updateError(null)
    useAppStore.getState().setFileTree([])
    useChatStore.getState().reset()

    try {
      await ensureCaseSubdirs(context.currentCase.path)
      const [tree, savedChat, llmConfig] = await Promise.all([
        listDirectory(context.currentCase.path),
        context.chatSnapshot
          ? Promise.resolve(context.chatSnapshot)
          : loadChatHistory(context.currentCase.path),
        loadLlmConfig(),
      ])
      if (contextGeneration.current !== generation) {
        return
      }

      useAppStore.getState().setFileTree(tree)
      if (llmConfig) {
        useAppStore.getState().setLlmConfig(llmConfig)
      }
      if (context.chatSnapshot) {
        applyAssistantChatSnapshot(context.chatSnapshot)
      } else {
        useChatStore.getState().setConversations(savedChat.conversations)
        useChatStore.getState().setMessages(savedChat.messages)
        const latestConversation = [...savedChat.conversations]
          .sort((left, right) => right.updatedAt - left.updatedAt)[0]
        if (latestConversation) {
          useChatStore.getState().setActiveConversation(latestConversation.id)
        }
      }
    } catch (loadError) {
      if (contextGeneration.current !== generation) {
        return
      }
      updateError(loadError instanceof Error ? loadError.message : String(loadError))
    } finally {
      if (contextGeneration.current === generation) {
        updateLoading(false)
      }
    }
  }, [updateError, updateLoading])

  useEffect(() => {
    if (loading || !pendingSkillRun.current) {
      return
    }
    const request = pendingSkillRun.current
    pendingSkillRun.current = null
    executeSkillRun(request)
  }, [executeSkillRun, loading])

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
    let unlistenSkillRun: (() => void) | undefined
    let unlistenClose: (() => void) | undefined

    void Promise.all([
      listenForAssistantWindowContext(applyContext),
      listenForAssistantSkillRun(handleSkillRun),
    ]).then(([nextUnlistenContext, nextUnlistenSkillRun]) => {
      if (disposed) {
        nextUnlistenContext()
        nextUnlistenSkillRun()
        return
      }
      unlistenContext = nextUnlistenContext
      unlistenSkillRun = nextUnlistenSkillRun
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
      unlistenSkillRun?.()
      unlistenClose?.()
      stopAutoSave()
    }
  }, [applyContext, handleSkillRun])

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
        <div className="flex h-full min-h-0 flex-col bg-[#FAF9F5]">
          <main className="min-h-0 flex-1 overflow-hidden bg-[#FAF9F5]">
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
                assistantWindowMode="standalone"
                onToggleAssistantWindowMode={dockAssistantWindowToMain}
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
