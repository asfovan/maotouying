import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { motion, useReducedMotion } from "motion/react"
import { ChevronDown, MessageSquare } from "lucide-react"
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { CaseFileLinkContext, type CaseFileLinker } from "@/components/markdown/case-file-link-context"
import { useChatStore, type DisplayMessage } from "@/stores/chat-store"
import { useAppStore } from "@/stores/app-store"
import { buildCaseFileIndex, parseInlineCodeFileReference } from "@/lib/case-file-reference"
import { showToast } from "@/stores/toast-store"
import { useChatSend } from "@/lib/use-chat-send"
import { cn } from "@/lib/utils"
import { formatWorkingElapsed, limitStreamingStatusLines } from "@/lib/chat-working-status"
import { ChatInput } from "./chat-input"
import { ChatMessage, StreamingMessage } from "./chat-message"
import {
  AssistantWelcomeActions,
  AssistantWelcomeHeader,
} from "./assistant-new-conversation"
import { PermissionInlinePrompt } from "./permission-inline-prompt"
import { formatChatRoundDate, getChatDateMarkerVisibility } from "@/lib/chat-time"
import { useLlmAccessDecision } from "@/lib/llm-access"

const SCROLL_BOTTOM_THRESHOLD_PX = 48
const SMOOTH_SCROLL_MAX_VIEWPORTS = 3

type VirtualChatItem =
  | { kind: "message"; message: DisplayMessage; messageIndex: number }
  | { kind: "streaming" }
  | { kind: "permission" }

export function isChatViewportAwayFromBottom(
  viewport: Pick<HTMLElement, "clientHeight" | "scrollHeight" | "scrollTop">,
): boolean {
  const distance = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight
  return distance > SCROLL_BOTTOM_THRESHOLD_PX
}

export function ChatPanel() {
  const llmAccess = useLlmAccessDecision()
  const casePath = useAppStore((state) => state.currentCase?.path ?? null)
  const fileTree = useAppStore((state) => state.fileTree)
  const openFileTab = useAppStore((state) => state.openFileTab)

  // 整个聊天流共用一份解析器：一次 store 订阅、一次索引构建，覆盖虚拟列表、
  // 流式消息和所有卡片。
  const caseFileLinker = useMemo<CaseFileLinker>(() => ({
    resolveInlineCode: (raw) => parseInlineCodeFileReference(raw, {
      casePath,
      index: buildCaseFileIndex(fileTree),
    }),
    open: (absolutePath) => {
      // 索引可能因为应用外的文件改动而过期，这里兜一层提示。
      if (!openFileTab(absolutePath)) {
        showToast("文件已不在案件目录中，无法打开", "error")
      }
    },
  }), [casePath, fileTree, openFileTab])
  const activeConversationId = useChatStore((state) => state.activeConversationId)
  const allMessages = useChatStore((state) => state.messages)
  const isStreaming = useChatStore((state) => state.isStreaming)
  const streamingConversationId = useChatStore((state) => state.streamingConversationId)
  const streamingStartedAt = useChatStore((state) => state.streamingStartedAt)
  const streamingContent = useChatStore((state) => state.streamingContent)
  const streamingThinkingBlocks = useChatStore((state) => state.streamingThinkingBlocks)
  const streamingStatusById = useChatStore((state) => state.streamingStatusById)
  const streamingModelMeta = useChatStore((state) => state.streamingModelMeta)
  const ocrCachingFile = useChatStore((state) => state.ocrCachingFile)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const virtuosoRef = useRef<VirtuosoHandle>(null)
  const stickToBottomRef = useRef(true)
  const programmaticScrollRef = useRef(false)
  const programmaticScrollResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [scrollContainer, setScrollContainer] = useState<HTMLDivElement | null>(null)
  const [timerNow, setTimerNow] = useState(() => Date.now())
  const [showScrollToBottom, setShowScrollToBottom] = useState(false)
  const reduceMotion = useReducedMotion()
  const {
    sendMessage,
    stopMessage,
    regenerateMessage,
    continueMessage,
    refreshFileTree,
  } = useChatSend()

  const setScrollViewport = useCallback((node: HTMLDivElement | null) => {
    scrollContainerRef.current = node
    setScrollContainer(node)
  }, [])

  const activeMessages = useMemo(
    () => activeConversationId
      ? allMessages.filter((message) => message.conversationId === activeConversationId)
      : [],
    [activeConversationId, allMessages],
  )
  const lastAssistantId = useMemo(
    () => [...activeMessages].reverse().find((message) => message.role === "assistant")?.id,
    [activeMessages],
  )
  const roundDateMarkerVisibility = useMemo(
    () => getChatDateMarkerVisibility(activeMessages),
    [activeMessages],
  )
  // A tool round and the answer that follows it are stored as separate assistant
  // messages; back to back they are one reply, so only the first carries a header.
  const turnContinuation = useMemo(
    () => activeMessages.map((message, index) => (
      message.role === "assistant" && activeMessages[index - 1]?.role === "assistant"
    )),
    [activeMessages],
  )
  // The live block is part of that same reply whenever the turn already emitted one.
  const streamingIsTurnContinuation = activeMessages[activeMessages.length - 1]?.role === "assistant"
  const isActiveConversationStreaming = isStreaming
    && streamingConversationId !== null
    && streamingConversationId === activeConversationId
  const showStreamingMessage = isActiveConversationStreaming
  const showWelcome = activeMessages.length === 0 && !isStreaming

  const virtualItems = useMemo<VirtualChatItem[]>(() => [
    ...activeMessages.map((message, messageIndex) => ({
      kind: "message" as const,
      message,
      messageIndex,
    })),
    ...(showStreamingMessage ? [{ kind: "streaming" as const }] : []),
    { kind: "permission" as const },
  ], [activeMessages, showStreamingMessage])

  const statusLines = useMemo(() => {
    const lines = ocrCachingFile
      ? [`正在 OCR 缓存 ${ocrCachingFile}，首次读取较慢…`]
      : Object.values(streamingStatusById).filter((status) => status.trim())
    return limitStreamingStatusLines(lines)
  }, [ocrCachingFile, streamingStatusById])
  const workingElapsedSeconds = isActiveConversationStreaming && streamingStartedAt
    ? Math.max(0, Math.floor((timerNow - streamingStartedAt) / 1000))
    : 0
  const workingStatusText = isActiveConversationStreaming && streamingStartedAt
    ? `已用时 ${formatWorkingElapsed(workingElapsedSeconds)}`
    : null

  const handleAtBottomStateChange = useCallback((atBottom: boolean) => {
    if (atBottom) {
      programmaticScrollRef.current = false
      stickToBottomRef.current = true
      setShowScrollToBottom(false)
      return
    }
    if (!programmaticScrollRef.current) {
      stickToBottomRef.current = false
      setShowScrollToBottom(true)
    }
  }, [])

  const scrollToBottom = useCallback((preferSmooth = true) => {
    const container = scrollContainerRef.current
    if (!container) return

    const distance = Math.max(
      0,
      container.scrollHeight - container.scrollTop - container.clientHeight,
    )
    const behavior: ScrollBehavior = preferSmooth
      && !reduceMotion
      && distance <= container.clientHeight * SMOOTH_SCROLL_MAX_VIEWPORTS
      ? "smooth"
      : "auto"

    programmaticScrollRef.current = true
    stickToBottomRef.current = true
    setShowScrollToBottom(false)
    if (programmaticScrollResetTimerRef.current) {
      clearTimeout(programmaticScrollResetTimerRef.current)
    }
    if (virtuosoRef.current) {
      virtuosoRef.current.scrollToIndex({ index: "LAST", align: "end", behavior })
    } else {
      container.scrollTo({ top: container.scrollHeight, behavior })
    }

    programmaticScrollResetTimerRef.current = setTimeout(() => {
      programmaticScrollResetTimerRef.current = null
      if (scrollContainerRef.current !== container) return
      programmaticScrollRef.current = false
      const awayFromBottom = isChatViewportAwayFromBottom(container)
      stickToBottomRef.current = !awayFromBottom
      setShowScrollToBottom(awayFromBottom)
    }, behavior === "smooth" ? 700 : 250)
  }, [reduceMotion])

  useEffect(() => () => {
    if (programmaticScrollResetTimerRef.current) {
      clearTimeout(programmaticScrollResetTimerRef.current)
    }
  }, [])

  useEffect(() => {
    stickToBottomRef.current = true
    programmaticScrollRef.current = true
    setShowScrollToBottom(false)
    const frameId = window.requestAnimationFrame(() => scrollToBottom(false))
    return () => window.cancelAnimationFrame(frameId)
  }, [activeConversationId, scrollContainer, scrollToBottom])

  useEffect(() => {
    if (!isActiveConversationStreaming || !streamingStartedAt) return

    setTimerNow(Date.now())
    const timerId = window.setInterval(() => setTimerNow(Date.now()), 1000)
    return () => window.clearInterval(timerId)
  }, [isActiveConversationStreaming, streamingStartedAt])

  const handleRegenerate = useCallback(() => {
    void regenerateMessage()
  }, [regenerateMessage])
  const handleContinue = useCallback(() => {
    void continueMessage()
  }, [continueMessage])
  const handleSaved = useCallback(() => {
    void refreshFileTree()
  }, [refreshFileTree])
  const renderVirtualItem = useCallback((_index: number, item: VirtualChatItem) => {
    if (item.kind === "streaming") {
      return (
        <div
          className={cn(
            "mx-auto w-full max-w-6xl px-4 sm:px-6",
            streamingIsTurnContinuation ? "pb-2" : "pb-7",
          )}
        >
          <StreamingMessage
            content={streamingContent}
            thinkingBlocks={streamingThinkingBlocks}
            statusLines={statusLines}
            workingStatusText={workingStatusText}
            modelMeta={streamingModelMeta}
            isTurnContinuation={streamingIsTurnContinuation}
          />
        </div>
      )
    }
    if (item.kind === "permission") {
      return (
        <div className="mx-auto w-full max-w-6xl px-4 pb-6 sm:px-6">
          <PermissionInlinePrompt />
        </div>
      )
    }

    const { message, messageIndex } = item
    const isContinuation = turnContinuation[messageIndex] ?? false
    return (
      <div className={cn("mx-auto w-full max-w-6xl px-4 sm:px-6", isContinuation ? "pb-2" : "pb-7")}>
        <div className={message.role === "user" ? "space-y-3" : undefined}>
          {roundDateMarkerVisibility[messageIndex] ? (
            <ChatRoundDate timestamp={message.timestamp} />
          ) : null}
          <ChatMessage
            message={message}
            isLastAssistant={message.id === lastAssistantId}
            isTurnContinuation={isContinuation}
            onRegenerate={llmAccess.allowed ? handleRegenerate : undefined}
            onContinue={llmAccess.allowed ? handleContinue : undefined}
            onSaved={handleSaved}
          />
        </div>
      </div>
    )
  }, [
    handleContinue,
    handleRegenerate,
    handleSaved,
    lastAssistantId,
    llmAccess.allowed,
    roundDateMarkerVisibility,
    statusLines,
    streamingContent,
    streamingIsTurnContinuation,
    streamingModelMeta,
    streamingThinkingBlocks,
    turnContinuation,
    workingStatusText,
  ])

  return (
    <CaseFileLinkContext.Provider value={caseFileLinker}>
    <div className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-workspace [container-type:inline-size]">
      <ScrollArea
        fadeEdges
        viewportRef={setScrollViewport}
        className="min-h-0 flex-1 [--scroll-fade-color:var(--workspace)]"
        viewportClassName="bg-workspace"
      >
        {showWelcome ? (
          <div className="mx-auto flex min-h-full w-full max-w-6xl flex-col px-4 py-6 sm:px-6">
            <motion.div
              key="assistant-welcome"
              initial={reduceMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reduceMotion ? 0 : 0.18, ease: "easeOut" }}
              className="mx-auto my-auto flex w-full min-w-0 max-w-[960px] flex-col items-center gap-4 py-2"
            >
              <AssistantWelcomeHeader conversationId={activeConversationId} />
              <div className="w-full min-w-0 max-w-[732px]">
                <ChatInput
                  onSend={(text, mentionedFiles) => void sendMessage(text, { mentionedFiles })}
                  onStop={stopMessage}
                  isStreaming={isStreaming}
                  placeholder="描述案件问题，或从文件树引用材料"
                  presentation="welcome"
                  accessDecision={llmAccess}
                />
              </div>
              <AssistantWelcomeActions />
            </motion.div>
          </div>
        ) : activeMessages.length === 0 && !isActiveConversationStreaming ? (
          <div className="mx-auto flex min-h-full w-full max-w-6xl flex-col items-center justify-center gap-3 px-4 py-6 text-center text-muted-foreground sm:px-6">
            <MessageSquare className="h-8 w-8" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">AI 办案助手已就绪</p>
              <p className="text-xs">你可以就当前案件提问，也可以从文件树点击或右键选择“问 AI”引用材料。</p>
            </div>
          </div>
        ) : scrollContainer ? (
          <Virtuoso
            key={activeConversationId ?? "no-conversation"}
            ref={virtuosoRef}
            customScrollParent={scrollContainer}
            data={virtualItems}
            computeItemKey={(_index, item) => item.kind === "message"
              ? `${item.message.conversationId}:${item.message.id}:${item.messageIndex}`
              : item.kind}
            itemContent={renderVirtualItem}
            initialTopMostItemIndex={Math.max(0, virtualItems.length - 1)}
            atBottomThreshold={SCROLL_BOTTOM_THRESHOLD_PX}
            atBottomStateChange={handleAtBottomStateChange}
            followOutput={(atBottom) => atBottom || stickToBottomRef.current ? "auto" : false}
            increaseViewportBy={{ top: 800, bottom: 1200 }}
          />
        ) : null}
      </ScrollArea>

      {!showWelcome ? (
        <div className="relative z-20 shrink-0">
          {showScrollToBottom ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button unstyled
                    type="button"
                    aria-label="跳转到最新消息"
                    onClick={() => scrollToBottom(true)}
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
            className="w-full"
          >
            <ChatInput
              onSend={(text, mentionedFiles) => void sendMessage(text, { mentionedFiles })}
              onStop={stopMessage}
              isStreaming={isStreaming}
              placeholder="请输入案件问题"
              presentation="docked"
              accessDecision={llmAccess}
            />
          </motion.div>
        </div>
      ) : null}
    </div>
    </CaseFileLinkContext.Provider>
  )
}

function ChatRoundDate({ timestamp }: { timestamp: number }) {
  return (
    <div className="flex justify-center pb-3" aria-label={`对话日期 ${formatChatRoundDate(timestamp)}`}>
      <span className="rounded-full bg-[#EEEEEA] px-2.5 py-1 text-[12px] leading-none text-muted-foreground">
        {formatChatRoundDate(timestamp)}
      </span>
    </div>
  )
}
