import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import {
  ChevronDown,
  MessageSquare,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useChatStore } from "@/stores/chat-store"
import { useChatSend } from "@/lib/use-chat-send"
import { formatWorkingElapsed } from "@/lib/chat-working-status"
import { ChatInput } from "./chat-input"
import { ChatMessage, StreamingMessage } from "./chat-message"
import {
  AssistantWelcomeActions,
  AssistantWelcomeHeader,
} from "./assistant-new-conversation"
import { PermissionInlinePrompt } from "./permission-inline-prompt"
import { formatChatRoundDate, getChatDateMarkerVisibility } from "@/lib/chat-time"
import { cn } from "@/lib/utils"

const SCROLL_BOTTOM_THRESHOLD_PX = 48

export function isChatViewportAwayFromBottom(
  viewport: Pick<HTMLElement, "clientHeight" | "scrollHeight" | "scrollTop">,
): boolean {
  const distance = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight
  return distance > SCROLL_BOTTOM_THRESHOLD_PX
}

export function ChatPanel() {
  const activeConversationId = useChatStore((state) => state.activeConversationId)
  const allMessages = useChatStore((state) => state.messages)
  const isStreaming = useChatStore((state) => state.isStreaming)
  const streamingConversationId = useChatStore((state) => state.streamingConversationId)
  const streamingStartedAt = useChatStore((state) => state.streamingStartedAt)
  const streamingContent = useChatStore((state) => state.streamingContent)
  const streamingThinkingBlocks = useChatStore((state) => state.streamingThinkingBlocks)
  const streamingStatusText = useChatStore((state) => state.streamingStatusText)
  const streamingModelMeta = useChatStore((state) => state.streamingModelMeta)
  const ocrCachingFile = useChatStore((state) => state.ocrCachingFile)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const stickToBottomRef = useRef(true)
  const [timerNow, setTimerNow] = useState(() => Date.now())
  const [showScrollToBottom, setShowScrollToBottom] = useState(false)
  const reduceMotion = useReducedMotion()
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
  const roundDateMarkerVisibility = useMemo(
    () => getChatDateMarkerVisibility(activeMessages),
    [activeMessages],
  )

  const updateScrollToBottomVisibility = useCallback(() => {
    const container = scrollContainerRef.current
    if (!container) return

    const awayFromBottom = isChatViewportAwayFromBottom(container)
    stickToBottomRef.current = !awayFromBottom
    setShowScrollToBottom(awayFromBottom)
  }, [])

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const container = scrollContainerRef.current
    if (!container) return

    stickToBottomRef.current = true
    setShowScrollToBottom(false)
    container.scrollTo({ top: container.scrollHeight, behavior })
  }, [])

  useEffect(() => {
    const container = scrollContainerRef.current
    if (!container) return

    container.addEventListener("scroll", updateScrollToBottomVisibility, { passive: true })
    updateScrollToBottomVisibility()
    return () => container.removeEventListener("scroll", updateScrollToBottomVisibility)
  }, [updateScrollToBottomVisibility])

  useEffect(() => {
    const frameId = window.requestAnimationFrame(() => scrollToBottom("auto"))
    return () => window.cancelAnimationFrame(frameId)
  }, [activeConversationId, scrollToBottom])

  useEffect(() => {
    if (!stickToBottomRef.current) return

    const frameId = window.requestAnimationFrame(() => scrollToBottom("auto"))
    return () => window.cancelAnimationFrame(frameId)
  }, [activeMessages.length, lastMessageId, scrollToBottom, streamingContent])

  const isActiveConversationStreaming =
    isStreaming && streamingConversationId !== null && streamingConversationId === activeConversationId

  const statusContent = ocrCachingFile
    ? `正在 OCR 缓存 ${ocrCachingFile}，首次读取较慢…`
    : streamingStatusText
  const workingElapsedSeconds =
    isActiveConversationStreaming && streamingStartedAt
      ? Math.max(0, Math.floor((timerNow - streamingStartedAt) / 1000))
      : 0
  const workingStatusText =
    isActiveConversationStreaming && streamingStartedAt
      ? `working... ${formatWorkingElapsed(workingElapsedSeconds)}`
      : null
  const showStreamingMessage = isActiveConversationStreaming
  const showWelcome = activeMessages.length === 0 && !isStreaming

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
    <div className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-workspace">
      <ScrollArea
        fadeEdges
        viewportRef={scrollContainerRef}
        className="min-h-0 flex-1 [--scroll-fade-color:var(--workspace)]"
        viewportClassName="bg-workspace"
      >
        <div className="mx-auto flex min-h-full w-full max-w-6xl flex-col px-4 py-6 sm:px-6">
          {showWelcome ? null : activeMessages.length === 0 && !isActiveConversationStreaming ? (
            <div className="flex min-h-[320px] flex-1 flex-col items-center justify-center gap-3 text-center text-muted-foreground">
              <MessageSquare className="h-8 w-8" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-foreground">AI 办案助手已就绪</p>
                <p className="text-xs">
                  你可以就当前案件提问，也可以从文件树点击或右键选择“问 AI”引用材料。
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-7">
              {activeMessages.map((message, messageIndex) => (
                <div
                  key={`${message.id}:${messageIndex}`}
                  className={message.role === "user" ? "space-y-3" : undefined}
                >
                  {roundDateMarkerVisibility[messageIndex] ? (
                    <ChatRoundDate timestamp={message.timestamp} />
                  ) : null}
                  <ChatMessage
                    message={message}
                    isLastAssistant={message.id === lastAssistantId}
                    onRegenerate={() => {
                      void regenerateMessage()
                    }}
                    onSaved={() => {
                      void refreshFileTree()
                    }}
                  />
                </div>
              ))}
              {showStreamingMessage && (
                <StreamingMessage
                  content={streamingContent}
                  thinkingBlocks={streamingThinkingBlocks}
                  statusText={statusContent}
                  workingStatusText={workingStatusText}
                  modelMeta={streamingModelMeta}
                />
              )}
              <PermissionInlinePrompt />
            </div>
          )}
        </div>
      </ScrollArea>

      <AnimatePresence>
        {showWelcome ? (
          <motion.div
            key="assistant-welcome-chrome"
            initial={reduceMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
            transition={{ duration: reduceMotion ? 0 : 0.18, ease: "easeOut" }}
            className="pointer-events-none absolute inset-0 z-10 flex justify-center overflow-hidden px-6 py-8"
          >
            <div className="grid h-full min-h-0 w-full max-w-[960px] grid-rows-[minmax(0,1fr)_188px_minmax(0,1fr)]">
              <div className="self-end pb-3">
                <AssistantWelcomeHeader conversationId={activeConversationId} />
              </div>
              <div aria-hidden="true" />
              <div className="pointer-events-auto self-start pt-[3px]">
                <AssistantWelcomeActions />
              </div>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <div className={cn(
        "z-20",
        showWelcome
          ? "pointer-events-none absolute inset-0 flex items-center justify-center px-6 py-8"
          : "relative shrink-0",
      )}>
        {!showWelcome && showScrollToBottom ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button unstyled
                  type="button"
                  aria-label="跳转到最新消息"
                  onClick={() => scrollToBottom("smooth")}
                  className="absolute -top-10 left-1/2 z-30 flex size-[34px] -translate-x-1/2 items-center justify-center rounded-full bg-white text-muted-foreground shadow-[0_4px_14px_rgb(37_38_34/14%)] transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              }
            >
              <ChevronDown className="size-4" aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent>跳转到最新消息</TooltipContent>
          </Tooltip>
        ) : null}
        <motion.div
          layout
          transition={{
            layout: reduceMotion
              ? { duration: 0 }
              : { duration: 0.28, ease: [0.22, 1, 0.36, 1] },
          }}
          className={cn(
            "pointer-events-auto w-full",
            showWelcome && "max-w-[732px]",
          )}
        >
          <ChatInput
            onSend={(text, mentionedFiles) => {
              void sendMessage(text, { mentionedFiles })
            }}
            onStop={stopMessage}
            isStreaming={isStreaming}
            placeholder={showWelcome
              ? "描述案件问题，或从文件树引用材料"
              : "请输入案件问题"}
            presentation={showWelcome ? "welcome" : "docked"}
          />
        </motion.div>
      </div>
    </div>
  )

  return chatContent
}

function ChatRoundDate({ timestamp }: { timestamp: number }) {
  return (
    <div className="flex justify-center" aria-label={`对话日期 ${formatChatRoundDate(timestamp)}`}>
      <span className="rounded-full bg-[#EEEEEA] px-2.5 py-1 text-[12px] leading-none text-muted-foreground">
        {formatChatRoundDate(timestamp)}
      </span>
    </div>
  )
}
