import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { History, MessageSquare, Plus, Trash2 } from "lucide-react"
import { normalizePath } from "@/lib/path-utils"
import { deleteFile } from "@/commands/fs"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  type ResizablePanelRef,
} from "@/components/ui/resizable"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useAppStore } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"
import { useChatSend } from "@/lib/use-chat-send"
import { formatWorkingElapsed } from "@/lib/chat-working-status"
import {
  ASSISTANT_HISTORY_SIDEBAR_MAX_WIDTH,
  ASSISTANT_HISTORY_SIDEBAR_MIN_WIDTH,
} from "@/lib/assistant-window-layout"
import { cn } from "@/lib/utils"
import { ChatInput } from "./chat-input"
import { ChatMessage, StreamingMessage } from "./chat-message"
import { PermissionInlinePrompt } from "./permission-inline-prompt"

const SIDEBAR_COLLAPSE_TRANSITION_MS = 180

function ConversationSidebar({
  resizable = false,
}: {
  resizable?: boolean
}) {
  const conversations = useChatStore((state) => state.conversations)
  const activeConversationId = useChatStore((state) => state.activeConversationId)
  const createConversation = useChatStore((state) => state.createConversation)
  const deleteConversation = useChatStore((state) => state.deleteConversation)
  const setActiveConversation = useChatStore((state) => state.setActiveConversation)
  const currentCase = useAppStore((state) => state.currentCase)

  const sorted = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt)

  const handleDeleteConversation = useCallback(
    async (conversationId: string) => {
      deleteConversation(conversationId)
      if (!currentCase) return
      const root = normalizePath(currentCase.path)
      await deleteFile(`${root}/.zhenguo/chats/${conversationId}.json`).catch(() => {})
    },
    [currentCase, deleteConversation],
  )

  return (
    <div
      id="chat-conversation-sidebar"
      className={cn(
        "flex h-full min-w-0 flex-col",
        resizable ? "w-full bg-transparent" : "w-52 shrink-0 border-r bg-muted/20",
      )}
    >
      <div className={cn("border-b p-2", resizable && "pr-5")}>
        <Button
          variant="outline"
          size="sm"
          className="w-full gap-2"
          onClick={() => createConversation()}
        >
          <Plus className="h-3.5 w-3.5" />
          新对话
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto py-1">
        {sorted.length === 0 ? (
          <p className="px-3 py-4 text-center text-xs text-muted-foreground">
            暂无对话
          </p>
        ) : (
          sorted.map((conversation) => {
            const isActive = conversation.id === activeConversationId
            return (
              <Button unstyled
                variant="ghost"
                key={conversation.id}
                onClick={() => setActiveConversation(conversation.id)}
                className={`group mx-1 my-0.5 flex w-[calc(100%-0.5rem)] items-start justify-between rounded-md px-2 py-2 text-left text-xs transition-colors ${
                  isActive
                    ? "bg-[#F2EEE6] text-emphasis"
                    : "text-foreground hover:bg-accent"
                }`}
              >
                <span className="line-clamp-2 flex-1 leading-snug">
                  {conversation.title}
                </span>
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(event) => {
                    event.stopPropagation()
                    void handleDeleteConversation(conversation.id)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault()
                      event.stopPropagation()
                      void handleDeleteConversation(conversation.id)
                    }
                  }}
                  className="ml-2 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100"
                >
                  <Trash2 className="h-3 w-3" />
                </span>
              </Button>
            )
          })
        )}
      </div>
    </div>
  )
}

interface ChatPanelProps {
  compact?: boolean
  conversationSidebarLayout?: ConversationSidebarLayout
  onToggleConversationSidebar?: () => void
  showConversationSidebar?: boolean
}

export interface ConversationSidebarLayoutState {
  width: number
  collapsed: boolean
}

export interface ConversationSidebarLayout extends ConversationSidebarLayoutState {
  onChange: (next: ConversationSidebarLayoutState) => void
}

export function ChatPanel({
  compact = false,
  conversationSidebarLayout,
  onToggleConversationSidebar,
  showConversationSidebar,
}: ChatPanelProps) {
  const activeConversationId = useChatStore((state) => state.activeConversationId)
  const createConversation = useChatStore((state) => state.createConversation)
  const allMessages = useChatStore((state) => state.messages)
  const isStreaming = useChatStore((state) => state.isStreaming)
  const streamingConversationId = useChatStore((state) => state.streamingConversationId)
  const streamingStartedAt = useChatStore((state) => state.streamingStartedAt)
  const streamingContent = useChatStore((state) => state.streamingContent)
  const streamingThinkingBlocks = useChatStore((state) => state.streamingThinkingBlocks)
  const streamingStatusText = useChatStore((state) => state.streamingStatusText)
  const ocrCachingFile = useChatStore((state) => state.ocrCachingFile)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const conversationSidebarPanelRef = useRef<ResizablePanelRef | null>(null)
  const [timerNow, setTimerNow] = useState(() => Date.now())
  const [localShowConversationSidebar, setLocalShowConversationSidebar] = useState(() => !compact)
  const [conversationSidebarPixelWidth, setConversationSidebarPixelWidth] = useState(
    () => conversationSidebarLayout?.collapsed ? 0 : conversationSidebarLayout?.width ?? 0,
  )
  const [renderResizableConversationSidebar, setRenderResizableConversationSidebar] = useState(
    () => !conversationSidebarLayout?.collapsed,
  )
  const { sendMessage, stopMessage, regenerateMessage, refreshFileTree } = useChatSend()

  const activeMessages = useMemo(
    () =>
      activeConversationId
        ? allMessages.filter((message) => message.conversationId === activeConversationId)
        : [],
    [activeConversationId, allMessages],
  )
  const lastAssistantId = useMemo(
    () => [...activeMessages].reverse().find((message) => message.role === "assistant")?.id,
    [activeMessages],
  )
  const lastMessageId = activeMessages.length > 0 ? activeMessages[activeMessages.length - 1]?.id : null

  useEffect(() => {
    const container = scrollContainerRef.current
    if (container) {
      container.scrollTop = container.scrollHeight
    }
  }, [activeMessages.length, lastMessageId, streamingContent])

  const shouldShowConversationSidebar = conversationSidebarLayout
    ? !conversationSidebarLayout.collapsed
    : showConversationSidebar ?? localShowConversationSidebar
  const isActiveConversationStreaming =
    isStreaming && streamingConversationId !== null && streamingConversationId === activeConversationId

  const statusContent = ocrCachingFile
    ? `正在 OCR 缓存 ${ocrCachingFile}，首次读取较慢…`
    : streamingStatusText
  const hasStreamingContent = Boolean(streamingContent.trim())
  const transientAssistantContent = hasStreamingContent ? streamingContent : statusContent
  const workingElapsedSeconds =
    isActiveConversationStreaming && streamingStartedAt
      ? Math.max(0, Math.floor((timerNow - streamingStartedAt) / 1000))
      : 0
  const workingStatusText =
    isActiveConversationStreaming && streamingStartedAt
      ? `working... ${formatWorkingElapsed(workingElapsedSeconds)}`
      : null
  const showStreamingMessage = isActiveConversationStreaming

  useEffect(() => {
    if (showConversationSidebar !== undefined) {
      return
    }

    setLocalShowConversationSidebar(!compact)
  }, [compact, showConversationSidebar])

  useEffect(() => {
    if (!conversationSidebarLayout) {
      return
    }

    if (!conversationSidebarLayout.collapsed) {
      setRenderResizableConversationSidebar(true)
      return
    }

    const timerId = window.setTimeout(() => {
      setRenderResizableConversationSidebar(false)
    }, SIDEBAR_COLLAPSE_TRANSITION_MS)
    return () => window.clearTimeout(timerId)
  }, [conversationSidebarLayout?.collapsed])

  useEffect(() => {
    if (!conversationSidebarLayout) {
      return
    }

    const frameId = window.requestAnimationFrame(() => {
      if (conversationSidebarLayout.collapsed) {
        conversationSidebarPanelRef.current?.collapse()
      } else {
        conversationSidebarPanelRef.current?.resize(conversationSidebarLayout.width)
      }
    })
    return () => window.cancelAnimationFrame(frameId)
  }, [conversationSidebarLayout?.collapsed, conversationSidebarLayout?.width])

  const handleToggleConversationSidebar = useCallback(() => {
    if (onToggleConversationSidebar) {
      onToggleConversationSidebar()
      return
    }

    setLocalShowConversationSidebar((value) => !value)
  }, [onToggleConversationSidebar])

  const handleCreateConversation = useCallback(() => {
    createConversation()
  }, [createConversation])

  const handleToggleResizableConversationSidebar = useCallback(() => {
    if (!conversationSidebarLayout) {
      return
    }

    if (conversationSidebarLayout.collapsed) {
      setRenderResizableConversationSidebar(true)
      conversationSidebarLayout.onChange({
        width: conversationSidebarLayout.width,
        collapsed: false,
      })
      window.requestAnimationFrame(() => {
        conversationSidebarPanelRef.current?.resize(conversationSidebarLayout.width)
      })
      return
    }

    const currentWidth = conversationSidebarPanelRef.current?.getSize().inPixels
    const nextWidth = typeof currentWidth === "number" && currentWidth > 0
      ? currentWidth
      : conversationSidebarLayout.width
    conversationSidebarPanelRef.current?.collapse()
    conversationSidebarLayout.onChange({
      width: nextWidth,
      collapsed: true,
    })
  }, [conversationSidebarLayout])

  const handleResizableLayoutChanged = useCallback((meta: { isUserInteraction: boolean }) => {
    if (!conversationSidebarLayout || !meta.isUserInteraction) {
      return
    }

    const panel = conversationSidebarPanelRef.current
    const size = panel?.getSize()
    const collapsed = panel?.isCollapsed() ?? false
    const width = !collapsed && size && size.inPixels > 0
      ? size.inPixels
      : conversationSidebarLayout.width
    conversationSidebarLayout.onChange({ width, collapsed })
  }, [conversationSidebarLayout])

  useEffect(() => {
    if (!isActiveConversationStreaming || !streamingStartedAt) {
      return
    }

    setTimerNow(Date.now())
    const timerId = window.setInterval(() => {
      setTimerNow(Date.now())
    }, 1000)

    return () => {
      window.clearInterval(timerId)
    }
  }, [isActiveConversationStreaming, streamingStartedAt])

  const chatContent = (
    <div className="flex h-full min-w-0 flex-1 flex-col">
      <ScrollArea
        fadeEdges
        viewportRef={scrollContainerRef}
        className="min-h-0 flex-1 [--scroll-fade-color:var(--workspace)]"
        viewportClassName={cn(
          "space-y-4 p-4",
          conversationSidebarLayout?.collapsed && "pl-12",
        )}
      >
          {activeMessages.length === 0 && !isActiveConversationStreaming ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-muted-foreground">
              <MessageSquare className="h-8 w-8" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-foreground">AI 办案助手已就绪</p>
                <p className="text-xs">
                  你可以就当前案件提问，也可以从文件树点击或右键选择“问 AI”引用材料。
                </p>
              </div>
            </div>
          ) : (
            <>
              {activeMessages.map((message) => (
                <ChatMessage
                  key={message.id}
                  message={message}
                  isLastAssistant={message.id === lastAssistantId}
                  onRegenerate={() => {
                    void regenerateMessage()
                  }}
                  onSaved={() => {
                    void refreshFileTree()
                  }}
                />
              ))}
              {showStreamingMessage && (
                <StreamingMessage
                  content={transientAssistantContent}
                  thinkingBlocks={streamingThinkingBlocks}
                />
              )}
              <PermissionInlinePrompt />
            </>
          )}
      </ScrollArea>

      <div
        className={cn(
          "border-t",
          conversationSidebarLayout ? "bg-transparent" : "bg-background",
        )}
      >
        {workingStatusText && (
          <div className="px-4 pt-1.5 font-mono text-[11px] leading-4 text-muted-foreground">
            {workingStatusText}
          </div>
        )}
        <ChatInput
          conversationSidebarVisible={shouldShowConversationSidebar}
          onSend={(text, mentionedFiles) => {
            void sendMessage(text, { mentionedFiles })
          }}
          onStop={stopMessage}
          onCreateConversation={handleCreateConversation}
          onToggleConversationSidebar={conversationSidebarLayout
            ? undefined
            : handleToggleConversationSidebar}
          isStreaming={isStreaming}
          placeholder="输入案件问题..."
        />
      </div>
    </div>
  )

  if (!conversationSidebarLayout) {
    return (
      <div className="flex h-full overflow-hidden">
        {shouldShowConversationSidebar && <ConversationSidebar />}
        {chatContent}
      </div>
    )
  }

  const toggleLabel = conversationSidebarLayout.collapsed
    ? "展开历史对话"
    : "隐藏历史对话"

  return (
    <div className="assistant-history-layout relative h-full min-h-0 overflow-hidden">
      <ResizablePanelGroup
        id="assistant-chat-panels"
        orientation="horizontal"
        resizeTargetMinimumSize={{ fine: 6, coarse: 24 }}
        className="assistant-history-panel-group min-w-0 overflow-hidden"
        onLayoutChanged={(_layout, meta) => handleResizableLayoutChanged(meta)}
      >
        <ResizablePanel
          id="assistant-history"
          panelRef={conversationSidebarPanelRef}
          defaultSize={conversationSidebarLayout.collapsed ? 0 : conversationSidebarLayout.width}
          minSize={ASSISTANT_HISTORY_SIDEBAR_MIN_WIDTH}
          maxSize={ASSISTANT_HISTORY_SIDEBAR_MAX_WIDTH}
          collapsedSize={0}
          collapsible
          groupResizeBehavior="preserve-pixel-size"
          onResize={(size) => {
            setConversationSidebarPixelWidth(size.inPixels)
          }}
          className="min-w-0 overflow-hidden"
        >
          {renderResizableConversationSidebar ? <ConversationSidebar resizable /> : null}
        </ResizablePanel>

        <ResizableHandle
          aria-label="调整历史记录栏宽度"
          disabled={conversationSidebarLayout.collapsed}
          className={cn(
            "shrink-0 transition-opacity duration-[180ms] motion-reduce:transition-none",
            conversationSidebarLayout.collapsed && "pointer-events-none opacity-0",
          )}
        />

        <ResizablePanel id="assistant-chat" minSize={320} className="min-w-0 overflow-hidden">
          {chatContent}
        </ResizablePanel>
      </ResizablePanelGroup>

      <Tooltip>
        <TooltipTrigger
          render={
            <Button unstyled
              variant="ghost"
              type="button"
              onClick={handleToggleResizableConversationSidebar}
              className={cn(
                "assistant-history-toggle absolute top-2.5 z-20 flex size-7 items-center justify-center rounded-md border bg-background text-muted-foreground shadow-sm hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A6A49B]/60",
                !conversationSidebarLayout.collapsed && "-translate-x-1/2",
              )}
              style={{
                left: conversationSidebarLayout.collapsed
                  ? 8
                  : conversationSidebarPixelWidth,
              }}
              aria-label={toggleLabel}
              aria-expanded={!conversationSidebarLayout.collapsed}
              aria-controls="chat-conversation-sidebar"
            />
          }
        >
          <History className="size-3.5" aria-hidden="true" />
        </TooltipTrigger>
        <TooltipContent side="right">{toggleLabel}</TooltipContent>
      </Tooltip>
    </div>
  )
}
