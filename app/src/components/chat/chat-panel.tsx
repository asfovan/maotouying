import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { MessageSquare, Plus, Trash2 } from "lucide-react"
import { normalizePath } from "@/lib/path-utils"
import { deleteFile } from "@/commands/fs"
import { Button } from "@/components/ui/button"
import { useAppStore } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"
import { useChatSend } from "@/lib/use-chat-send"
import { formatWorkingElapsed } from "@/lib/chat-working-status"
import { ChatInput } from "./chat-input"
import { ChatMessage, StreamingMessage } from "./chat-message"
import { PermissionInlinePrompt } from "./permission-inline-prompt"

function ConversationSidebar() {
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
    <div className="flex h-full w-52 shrink-0 flex-col border-r bg-muted/20">
      <div className="border-b p-2">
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
                    ? "bg-muted text-emphasis"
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
  onToggleConversationSidebar?: () => void
  showConversationSidebar?: boolean
}

export function ChatPanel({
  compact = false,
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
  const [timerNow, setTimerNow] = useState(() => Date.now())
  const [localShowConversationSidebar, setLocalShowConversationSidebar] = useState(() => !compact)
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

  const shouldShowConversationSidebar = showConversationSidebar ?? localShowConversationSidebar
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

  return (
    <div className="flex h-full overflow-hidden">
      {shouldShowConversationSidebar && <ConversationSidebar />}
      <div className="flex min-w-0 flex-1 flex-col">
        <div ref={scrollContainerRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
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
        </div>

        <div className="border-t bg-background">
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
            onToggleConversationSidebar={handleToggleConversationSidebar}
            isStreaming={isStreaming}
            placeholder="输入案件问题..."
          />
        </div>
      </div>
    </div>
  )
}
