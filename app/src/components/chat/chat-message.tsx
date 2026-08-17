import { memo, useCallback, useMemo, useRef, useState } from "react"
import { BookOpenCheck, Check, Copy, Info, Loader2, RefreshCw, TextSelect, TriangleAlert } from "lucide-react"
import {
  StatusIndicator,
  statusIndicatorVariantFor,
} from "@/components/chat/blocks/status-indicator"
import { ChatMessageActionButton } from "@/components/chat/chat-message-action-button"
import { SaveAssistantActions } from "@/components/chat/save-assistant-actions"
import {
  getThinkingBlockLabelPrefix,
  ThinkingBlock,
} from "@/components/chat/thinking-block"
import type { DisplayMessage } from "@/stores/chat-store"
import { useAppStore } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"
import { getSkill } from "@/lib/skills-registry"
import type { SaveTarget } from "@/lib/save-target"
import { SaveAssistantMessageDialog } from "@/components/chat/save-assistant-message-dialog"
import { CommitToMemoryButton } from "@/components/memory/commit-to-memory-button"
import { MarkdownContent } from "@/components/markdown/markdown-content"
import { FileOutputCard } from "@/components/chat/file-output-card"
import { PatchProposalCard } from "@/components/chat/patch-proposal-card"
import { MemoryUpdateCard } from "@/components/chat/memory-update-card"
import { ChatFileRef } from "@/components/chat/blocks/chat-file-ref"
import { useOpenCaseFile } from "@/hooks/use-open-case-file"
import {
  hasRenderableParts,
  MessagePartsRenderer,
} from "@/components/chat/parts/message-parts-renderer"
import { formatAppErrorDetail, toAppError } from "@/lib/app-error"
import { ChatModelMarker } from "@/components/chat/chat-model-marker"
import {
  Marker,
  MarkerContent,
  MarkerIcon,
} from "@/components/ui/marker"
import { cn } from "@/lib/utils"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  formatChatMessageFullTime,
  formatChatMessageTime,
} from "@/lib/chat-time"
import {
  formatAssistantMessageForSave,
  isFinalAssistantTextOutput,
} from "@/lib/chat-message-meta"
import {
  getPkulawChatMessageTaskId,
  startPkulawChatMessageVerification,
} from "@/lib/pkulaw-chat-message-task"
import { useBackgroundTaskStore } from "@/stores/background-task-store"
import { PkulawSelectionActions } from "@/components/editor/pkulaw-selection-actions"
import type { PkulawMarkdownSelection } from "@/lib/pkulaw-document-actions"

interface ChatMessageProps {
  message: DisplayMessage
  isLastAssistant?: boolean
  /**
   * This assistant message continues the previous one within the same turn. A
   * tool round and its final answer are stored as separate messages so the LLM
   * history stays well-formed, but they are one reply to the reader.
   */
  isTurnContinuation?: boolean
  onRegenerate?: () => void
  onContinue?: () => void
  onSaved?: (savedPath: string) => void
}

const ARTIFACT_TOOL_NAMES = new Set(["write_text_file", "propose_text_patch", "write_memory"])
const CHAT_SELECTION_ACTIONS = ["verify_provisions"] as const
function parseToolResultError(result?: string): string | undefined {
  if (!result) {
    return undefined
  }

  try {
    const parsed = JSON.parse(result) as { error?: unknown }
    return typeof parsed.error === "string" ? parsed.error : undefined
  } catch {
    return undefined
  }
}

function formatToolError(error: string): string {
  return formatAppErrorDetail(toAppError(error))
}

function shouldRenderToolCallMessage(message: DisplayMessage): boolean {
  return Boolean(
    message.toolCalls?.some((toolCall) =>
      ARTIFACT_TOOL_NAMES.has(toolCall.name) ||
      toolCall.error ||
      parseToolResultError(toolCall.result),
    ),
  )
}

export const ChatMessage = memo(function ChatMessage({
  message,
  isLastAssistant = false,
  isTurnContinuation = false,
  onRegenerate,
  onContinue,
  onSaved,
}: ChatMessageProps) {
  const openCaseFile = useOpenCaseFile()
  const isUser = message.role === "user"
  const isAssistant = message.role === "assistant"
  const isToolProgressMessage = isAssistant && Boolean(message.toolCalls?.length)
  const isFinalTextOutput = isFinalAssistantTextOutput(message)
  const hasParts = isAssistant && Boolean(message.parts?.length)
  const showParts = hasParts && hasRenderableParts(message.parts)
  const showToolCards = !hasParts && isToolProgressMessage && shouldRenderToolCallMessage(message)
  const [hovered, setHovered] = useState(false)
  const [saveTarget, setSaveTarget] = useState<SaveTarget | null>(null)
  const assistantContentRef = useRef<HTMLDivElement>(null)
  const currentCase = useAppStore((s) => s.currentCase)
  const llmConfig = useAppStore((s) => s.llmConfig)
  const pkulawTaskId = getPkulawChatMessageTaskId(message.conversationId, message.id)
  const isPkulawVerificationRunning = useBackgroundTaskStore((state) =>
    state.tasks.some((task) => task.id === pkulawTaskId && task.status === "running"),
  )
  const conversationTitle = useChatStore((s) =>
    s.conversations.find((conversation) => conversation.id === message.conversationId)?.title,
  )
  const fallbackSkillLabel = message.skillMeta
    ? `已应用技能：${message.skillMeta.skillName ?? getSkill(message.skillMeta.skillId)?.name ?? "技能"}`
    : undefined
  const displayUserContent = isUser
    ? (message.displayContent ?? fallbackSkillLabel ?? message.content)
    : message.content
  const assistantDisplayContent = isAssistant
    ? (message.displayContent ?? message.content)
    : message.content
  const assistantSaveContent = useMemo(
    () => formatAssistantMessageForSave(message),
    [message],
  )
  const handleVerifyProvisions = useCallback(() => {
    void startPkulawChatMessageVerification({
      conversationId: message.conversationId,
      messageId: message.id,
      content: assistantDisplayContent,
      config: llmConfig,
    })
  }, [assistantDisplayContent, llmConfig, message.conversationId, message.id])
  const handleVerifySelection = useCallback((selection: PkulawMarkdownSelection) => {
    void startPkulawChatMessageVerification({
      conversationId: message.conversationId,
      messageId: message.id,
      content: assistantDisplayContent,
      config: llmConfig,
      selection,
    })
  }, [assistantDisplayContent, llmConfig, message.conversationId, message.id])

  if (hasParts && !showParts && !message.content.trim()) {
    return null
  }

  if (!hasParts && isToolProgressMessage && !showToolCards) {
    return null
  }

  if (message.role === "system") {
    return (
      <Marker variant="separator" className="py-1 text-xs text-muted-foreground">
        <MarkerIcon className="size-3.5">
          <Info className="size-3.5" />
        </MarkerIcon>
        <MarkerContent className="max-w-[80%] whitespace-pre-wrap">
          {message.content}
        </MarkerContent>
      </Marker>
    )
  }

  return (
    <div
      className={cn("flex w-full", isUser ? "justify-end" : "justify-start")}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div
        className={cn(
          "min-w-0 space-y-2",
          isUser ? "max-w-[90%] sm:max-w-[75%]" : "w-full",
        )}
      >
        {isAssistant && !isTurnContinuation ? (
          <div className="flex flex-wrap items-center gap-2">
            <ChatModelMarker modelMeta={message.modelMeta} />
            <ChatContextMarker message={message} />
          </div>
        ) : null}

        {isAssistant && message.thinkingBlocks?.length ? (
          <ThinkingBlock
            blocks={message.thinkingBlocks}
            labelPrefix={getThinkingBlockLabelPrefix(message.modelMeta?.providerId)}
          />
        ) : null}
        {isUser && message.mentionedFiles?.length ? (
          <div className={`flex flex-wrap gap-2 ${isUser ? "justify-end" : "justify-start"}`}>
            {message.mentionedFiles.map((mention) => {
              const isDirectory = mention.kind === "directory"
              return (
                <ChatFileRef
                  key={mention.path}
                  path={mention.path}
                  isDirectory={isDirectory}
                  label={isDirectory ? `@${mention.title}/` : `@${mention.title}`}
                  onOpen={isDirectory ? undefined : () => openCaseFile(mention.path)}
                />
              )
            })}
          </div>
        ) : null}

        {isFinalTextOutput ? (
          <PkulawSelectionActions
            containerRef={assistantContentRef}
            enabled
            disabled={isPkulawVerificationRunning}
            runningAction={isPkulawVerificationRunning ? "verify_provisions" : null}
            actions={CHAT_SELECTION_ACTIONS}
            onRun={(_action, selection) => handleVerifySelection(selection)}
          />
        ) : null}

        <div ref={assistantContentRef} className="space-y-2">
          {hasParts && showParts ? (
            <MessagePartsRenderer
              parts={message.parts ?? []}
              messageId={message.id}
              skillMeta={message.skillMeta}
            />
          ) : null}

          {!hasParts && (isUser || message.content.trim()) && (
            <div
              className={cn(
                "text-sm text-foreground",
                isUser
                  ? "rounded-2xl border border-[#E7E4DB] bg-white px-4 py-2.5 shadow-[0_1px_2px_rgb(37_38_34/4%)]"
                  : "min-w-0 leading-7",
              )}
            >
              {isUser ? (
                <p className="whitespace-pre-wrap break-words">{displayUserContent}</p>
              ) : (
                <MarkdownContent content={assistantDisplayContent} />
              )}
            </div>
          )}

          {!hasParts && showToolCards ? (
            <ToolCallCards message={message} />
          ) : null}

          {isAssistant && message.generationMeta?.nonFatalError ? (
            <div className="flex items-start gap-2 rounded-lg border border-amber-300/60 bg-amber-50/70 px-3 py-2 text-xs leading-5 text-amber-900">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
              <span>回答正文已保留，但流结束时出现异常：{message.generationMeta.nonFatalError}</span>
            </div>
          ) : null}
        </div>

        {/* Only a finished answer can be copied, saved or remembered. A tool
            round mid-turn is not something the reader can act on. */}
        {isFinalTextOutput && (
          <div className="flex items-center gap-1">
            <CopyButton content={assistantDisplayContent} />
            <ChatMessageActionButton
              icon={isPkulawVerificationRunning ? Loader2 : BookOpenCheck}
              iconClassName={isPkulawVerificationRunning ? "animate-spin" : undefined}
              label={isPkulawVerificationRunning ? "校验中" : "法条校验"}
              onClick={handleVerifyProvisions}
              disabled={isPkulawVerificationRunning}
            />
            {currentCase && <SaveAssistantActions onSelectTarget={setSaveTarget} />}
            {currentCase && (
              <CommitToMemoryButton casePath={currentCase.path} content={assistantDisplayContent} />
            )}
            {isLastAssistant && onRegenerate && (
              <ChatMessageActionButton
                icon={RefreshCw}
                label="重新生成"
                onClick={onRegenerate}
                iconOnly
                className={hovered ? "opacity-100" : "pointer-events-none opacity-0"}
                tabIndex={hovered ? 0 : -1}
                ariaHidden={!hovered}
              />
            )}
            {isLastAssistant && message.generationMeta?.incomplete && onContinue ? (
              <ChatMessageActionButton
                icon={TextSelect}
                label="继续生成"
                onClick={onContinue}
              />
            ) : null}
            <AssistantMessageTimestamp timestamp={message.timestamp} />
          </div>
        )}
      </div>

      {currentCase && saveTarget && (
        <SaveAssistantMessageDialog
          open
          onOpenChange={(open) => {
            if (!open) {
              setSaveTarget(null)
            }
          }}
          content={assistantSaveContent}
          target={saveTarget}
          defaultFilename={message.skillMeta?.defaultFilename}
          conversationTitle={conversationTitle}
          casePath={currentCase.path}
          onSaved={onSaved}
        />
      )}
    </div>
  )
})

function ChatContextMarker({ message }: { message: DisplayMessage }) {
  const meta = message.generationMeta
  if (!meta?.contextCompacted && !meta?.autoContinued) {
    return null
  }

  const label = meta.compactionFallback
    ? "已裁剪旧轮次"
    : meta.contextCompacted
      ? "已压缩上下文"
      : "已自动续写"
  const before = meta.estimatedInputTokensBefore?.toLocaleString()
  const after = meta.estimatedInputTokensAfter?.toLocaleString()

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Marker className="w-fit cursor-default gap-1.5 text-xs text-muted-foreground/80 outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        }
      >
        <MarkerIcon className="size-3.5">
          <TextSelect className="size-3.5" />
        </MarkerIcon>
        <MarkerContent>{label}</MarkerContent>
      </TooltipTrigger>
      <TooltipContent className="max-w-72 leading-5">
        {meta.compactionFallback
          ? "自动摘要未成功，本次请求按完整对话轮次省略了较早内容；本地原消息仍完整保留。"
          : meta.contextCompacted
            ? "较早轮次已整理为低可信历史摘要；本地原消息仍完整保留。"
            : "回答达到单次输出上限后，应用已自动续写一次。"}
        {before && after ? ` 估算输入从 ${before} 降至 ${after} tokens。` : ""}
        {meta.incomplete ? " 自动续写后仍达到输出上限，可点击“继续生成”。" : ""}
      </TooltipContent>
    </Tooltip>
  )
}

function AssistantMessageTimestamp({ timestamp }: { timestamp: number }) {
  const shortTime = formatChatMessageTime(timestamp)
  const fullTime = formatChatMessageFullTime(timestamp)

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            tabIndex={0}
            aria-label={`消息时间 ${fullTime}`}
            className="ml-1 cursor-default text-[12px] text-muted-foreground/70 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        }
      >
        {shortTime}
      </TooltipTrigger>
      <TooltipContent>{fullTime}</TooltipContent>
    </Tooltip>
  )
}

function ToolCallCards({
  message,
}: {
  message: DisplayMessage
}) {
  const cards = message.toolCalls?.map((toolCall) => {
    if (toolCall.name === "write_text_file") {
      return <FileOutputCard key={toolCall.id} toolCall={toolCall} />
    }
    if (toolCall.name === "propose_text_patch") {
      return (
        <PatchProposalCard
          key={toolCall.id}
          toolCall={toolCall}
        />
      )
    }
    if (toolCall.name === "write_memory") {
      return <MemoryUpdateCard key={toolCall.id} toolCall={toolCall} />
    }

    const error = toolCall.error ?? parseToolResultError(toolCall.result)
    if (!error) {
      return null
    }

    return (
      <div
        key={toolCall.id}
        className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm"
      >
        <p className="font-medium text-destructive">{toolCall.name} 调用失败</p>
        <p className="mt-1 break-words text-muted-foreground">{formatToolError(error)}</p>
      </div>
    )
  }).filter(Boolean)

  if (!cards?.length) {
    return null
  }

  return <div className="space-y-2">{cards}</div>
}

export function StreamingMessage({
  content,
  thinkingBlocks,
  statusLines,
  workingStatusText,
  modelMeta,
  isTurnContinuation = false,
}: {
  content: string
  thinkingBlocks?: import("@/lib/llm-providers").ThinkingBlock[]
  statusLines?: string[]
  workingStatusText?: string | null
  modelMeta?: import("@/stores/chat-store").MessageModelMeta | null
  /** The turn already rendered a message above; this block continues it. */
  isTurnContinuation?: boolean
}) {
  const hasContent = Boolean(content.trim())

  return (
    <div className="flex w-full justify-start">
      <div className="w-full min-w-0 space-y-2">
        {isTurnContinuation ? null : <ChatModelMarker modelMeta={modelMeta ?? undefined} />}
        {thinkingBlocks?.length ? (
          <ThinkingBlock
            blocks={thinkingBlocks}
            labelPrefix={getThinkingBlockLabelPrefix(modelMeta?.providerId)}
          />
        ) : null}
        {hasContent ? (
          <div className="min-w-0 text-sm leading-7 text-foreground">
            {content.length >= 20_000 ? (
              <p className="whitespace-pre-wrap break-words">{content}</p>
            ) : (
              <MarkdownContent content={content} />
            )}
          </div>
        ) : (
          <div role="status" aria-live="polite" className="space-y-1">
            {(statusLines?.length ? statusLines : ["思考中"]).map((status, index) => (
              <Marker
                key={`${status}-${index}`}
                className="w-fit gap-1.5 text-xs text-muted-foreground"
              >
                <MarkerIcon className="size-3.5">
                  <StatusIndicator variant={statusIndicatorVariantFor(index)} />
                </MarkerIcon>
                <MarkerContent>
                  <span className="status-shimmer">{status}</span>
                  {index === 0 && workingStatusText ? (
                    <span className="ml-2 tabular-nums text-muted-foreground/60">
                      {workingStatusText}
                    </span>
                  ) : null}
                </MarkerContent>
              </Marker>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function CopyButton({ content }: { content: string }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = useCallback(async () => {
    await navigator.clipboard.writeText(content)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }, [content])

  return (
    <ChatMessageActionButton
      icon={copied ? Check : Copy}
      label={copied ? "已复制" : "复制"}
      onClick={() => {
        void handleCopy()
      }}
    />
  )
}
