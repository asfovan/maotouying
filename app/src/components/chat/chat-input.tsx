import { Textarea } from "@/components/ui/textarea"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Lock, Send, Square, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ChatModelToolbar } from "@/components/chat/chat-model-toolbar"
import { useAppStore } from "@/stores/app-store"
import type { LlmConfig } from "@/stores/app-store"
import {
  NEW_CONVERSATION_DRAFT_KEY,
  useChatStore,
  type MessageReference,
} from "@/stores/chat-store"
import { saveLlmConfig } from "@/lib/project-store"
import { useAuthStore, useBalanceState } from "@/stores/auth-store"
import { getProviderAccessState } from "@/lib/zhenguo-models"
import { validateChatLlmConfig } from "@/lib/llm-config"
import { showToast } from "@/stores/toast-store"
import { cn } from "@/lib/utils"
import type { LlmAccessDecision } from "@/lib/llm-access"
import { ChatCommandMenu } from "@/components/chat/chat-command-menu"
import {
  filterChatSlashCommands,
  WORKFLOW_CHAT_COMMAND_KEYS,
  type ChatSlashCommand,
  type ChatSlashCommandDefinition,
} from "@/lib/chat-slash-commands"
import { listOfferedChatSlashCommands } from "@/lib/chat-command-availability"
import { useWorkflowConfigs } from "@/hooks/use-workflow-configs"
import { useWorkflowActionDecisions } from "@/lib/workflow-authorization"

export type ChatInputPresentation = "docked" | "welcome"

const WORKFLOW_DENIAL_LABELS = {
  "login-required": "需登录",
  "disabled": "已停用",
  "verification-required": "待验证",
  "pending-verification": "验证中",
} as const

export function getChatSlashCommandQuery(value: string): string | null {
  const match = /^\/([^\s]*)$/.exec(value)
  return match?.[1] ?? null
}

interface ChatInputProps {
  onSend: (text: string, mentionedFiles?: MessageReference[]) => void
  onStop: () => void
  isStreaming: boolean
  placeholder?: string
  presentation?: ChatInputPresentation
  accessDecision?: LlmAccessDecision
  onAccessAction?: () => void
}

export function ChatInput({
  onSend,
  onStop,
  isStreaming,
  placeholder,
  presentation = "docked",
  accessDecision = { allowed: true, reason: "verified-membership" },
  onAccessAction,
}: ChatInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const composingRef = useRef(false)
  const [dismissedCommandValue, setDismissedCommandValue] = useState<string | null>(null)
  const [highlightedCommandIndex, setHighlightedCommandIndex] = useState(-1)
  const activeConversationId = useChatStore((state) => state.activeConversationId)
  const value = useChatStore((state) => (
    state.conversationDrafts[state.activeConversationId ?? NEW_CONVERSATION_DRAFT_KEY] ?? ""
  ))
  const setConversationDraft = useChatStore((state) => state.setConversationDraft)
  const llmConfig = useAppStore((state) => state.llmConfig)
  const userId = useAuthStore((state) => state.user?.id ?? null)
  const authenticated = useAuthStore((state) => state.status === "authenticated" && state.user !== null)
  const managedKeySyncStatus = useAuthStore((state) => state.managedKeySyncStatus)
  const balanceState = useBalanceState()
  const setLlmConfig = useAppStore((state) => state.setLlmConfig)
  const pendingChatMentions = useAppStore((state) => state.pendingChatMentions)
  const removePendingChatMention = useAppStore((state) => state.removePendingChatMention)
  const clearPendingChatMentions = useAppStore((state) => state.clearPendingChatMentions)
  const providerAccessState = getProviderAccessState(
    llmConfig.selectedProvider,
    llmConfig.apiKeys,
    balanceState,
    { authenticated, managedKeySyncStatus },
  )
  const providerBlocked = ![
    "available",
    "available-cached-syncing",
    "available-cached-sync-error",
    "balance-pending",
  ].includes(providerAccessState)
  const providerBlockedMessage = providerBlocked
    ? validateChatLlmConfig(llmConfig, balanceState) ?? "当前模型暂不可用。"
    : null
  const resolvedPlaceholder = placeholder ?? "请输入案件问题"
  const welcome = presentation === "welcome"
  const locked = !accessDecision.allowed
  const lockedLabel = locked && accessDecision.reason === "membership-required"
    ? "开通猫头鹰会员后即可使用 AI 能力"
    : locked ? accessDecision.message : null
  const workflowConfigs = useWorkflowConfigs().data
  const workflowDecisions = useWorkflowActionDecisions(WORKFLOW_CHAT_COMMAND_KEYS, "execute")
  const offeredCommands = useMemo(
    () => listOfferedChatSlashCommands(workflowConfigs),
    [workflowConfigs],
  )
  const commandStatuses = useMemo(() => {
    const statuses: Partial<Record<ChatSlashCommand, string>> = {}
    for (const command of offeredCommands) {
      if (command.kind !== "workflow") continue
      const decision = workflowDecisions[command.workflowKey]
      if (!decision || decision.allowed) continue
      statuses[command.command] = WORKFLOW_DENIAL_LABELS[decision.reason]
    }
    return statuses
  }, [offeredCommands, workflowDecisions])
  const slashCommandQuery = getChatSlashCommandQuery(value)
  const slashCommandMatches = useMemo(
    () => slashCommandQuery === null
      ? []
      : filterChatSlashCommands(slashCommandQuery, offeredCommands),
    [offeredCommands, slashCommandQuery],
  )
  const commandMenuOpen = !locked
    && !isStreaming
    && slashCommandQuery !== null
    && value !== dismissedCommandValue
    && slashCommandMatches.length > 0

  const setValue = useCallback((nextValue: string) => {
    setConversationDraft(activeConversationId, nextValue)
  }, [activeConversationId, setConversationDraft])

  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return

    textarea.style.height = "auto"
    if (value) {
      textarea.style.height = `${Math.min(textarea.scrollHeight, 120)}px`
    }
  }, [value])

  useEffect(() => {
    setHighlightedCommandIndex(-1)
  }, [slashCommandQuery])

  const persistLlmConfig = useCallback(
    (nextConfig: LlmConfig) => {
      setLlmConfig(nextConfig)
      if (userId === null) return
      void saveLlmConfig(userId, nextConfig).catch((error) => {
        console.error("Failed to persist LLM config:", error)
      })
    },
    [setLlmConfig, userId],
  )

  const handleInput = useCallback((event: React.ChangeEvent<HTMLTextAreaElement>) => {
    const nextValue = event.target.value
    setValue(nextValue)
    if (dismissedCommandValue !== nextValue) {
      setDismissedCommandValue(null)
    }
    const textarea = event.target
    textarea.style.height = "auto"
    textarea.style.height = `${Math.min(textarea.scrollHeight, 120)}px`
  }, [dismissedCommandValue, setValue])

  const selectSlashCommand = useCallback((command: ChatSlashCommandDefinition) => {
    const nextValue = `${command.command} `
    setValue(nextValue)
    setDismissedCommandValue(nextValue)
    window.requestAnimationFrame(() => textareaRef.current?.focus())
  }, [setValue])

  const handleSend = useCallback(() => {
    const trimmed = value.trim()
    if (!trimmed || isStreaming || locked) return
    if (providerBlockedMessage) {
      showToast(providerBlockedMessage, "warning")
      return
    }

    const mentionPrefix = pendingChatMentions
      .map((item) => item.kind === "directory" ? `\`@${item.title}/\`` : `\`@${item.title}\``)
      .join(" ")
    const composed = mentionPrefix ? `${mentionPrefix}\n${trimmed}` : trimmed

    onSend(composed, pendingChatMentions)
    setValue("")
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto"
    }
  }, [isStreaming, locked, onSend, pendingChatMentions, providerBlockedMessage, setValue, value])

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.nativeEvent.isComposing || composingRef.current) {
        return
      }
      if (commandMenuOpen) {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault()
          const direction = event.key === "ArrowDown" ? 1 : -1
          setHighlightedCommandIndex((current) => {
            if (current < 0) {
              return direction > 0 ? 0 : slashCommandMatches.length - 1
            }
            return (current + direction + slashCommandMatches.length) % slashCommandMatches.length
          })
          return
        }
        if (event.key === "Enter" || event.key === "Tab") {
          event.preventDefault()
          const command = slashCommandMatches[highlightedCommandIndex] ?? slashCommandMatches[0]
          if (command) selectSlashCommand(command)
          return
        }
        if (event.key === "Escape") {
          event.preventDefault()
          setDismissedCommandValue(value)
          return
        }
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault()
        handleSend()
      }
    },
    [
      commandMenuOpen,
      handleSend,
      highlightedCommandIndex,
      selectSlashCommand,
      slashCommandMatches,
      value,
    ],
  )

  return (
    <div
      className={cn(
        "w-full",
        welcome ? "p-0" : "px-[clamp(24px,calc(20%_-_96px),200px)] pb-4 pt-2",
      )}
      data-presentation={presentation}
    >
      <div className={cn(
        "border border-[#E2DFD8] bg-white shadow-[0_4px_16px_rgb(37_38_34/7%)] dark:border-border dark:bg-card",
        welcome
          ? "flex min-h-[156px] flex-col rounded-[20px] px-5 py-3 shadow-[0_12px_34px_rgb(37_38_34/10%)]"
          : "rounded-[18px] px-4 py-3",
      )}>
        {pendingChatMentions.length > 0 && (
          <div className="relative mb-3 p-2 pr-9">
            <div className="flex flex-wrap gap-2">
              {pendingChatMentions.map((mention) => (
                <span
                  key={mention.path}
                  className="inline-flex items-center gap-1 rounded-md bg-[#E7E4DB] px-2 py-1 font-mono text-xs text-slate-700 dark:text-slate-300"
                >
                  <span>{mention.kind === "directory" ? "📁" : "📄"}</span>
                  <span>{mention.kind === "directory" ? `\`@${mention.title}/\`` : `\`@${mention.title}\``}</span>
                  <Button unstyled
                    variant="ghost"
                    type="button"
                    onClick={() => removePendingChatMention(mention.path)}
                    className="rounded p-0.5 opacity-70 hover:bg-surface-hover hover:opacity-100"
                    aria-label={`移除 ${mention.title}`}
                  >
                    <X className="h-3 w-3" />
                  </Button>
                </span>
              ))}
            </div>
            <Button unstyled
              variant="ghost"
              type="button"
              onClick={clearPendingChatMentions}
              className="absolute right-1.5 top-1.5 inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
              aria-label="移除全部引用文件"
              tooltip="全部移除"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}
        <div className={cn("relative", welcome && "flex-1")}>
          {locked ? (
            <Button
              unstyled
              type="button"
              onClick={onAccessAction}
              disabled={!onAccessAction}
              className={cn(
                "flex w-full items-start gap-2 rounded-lg text-left text-sm leading-6 text-muted-foreground transition-colors enabled:hover:text-foreground disabled:cursor-default disabled:opacity-100",
                welcome ? "min-h-[60px]" : "min-h-6",
              )}
              aria-label={lockedLabel ?? undefined}
            >
              <Lock className="mt-1 size-4 shrink-0 text-amber-600" aria-hidden="true" />
              <span>{lockedLabel}</span>
            </Button>
          ) : (
            <>
              {commandMenuOpen ? (
                <ChatCommandMenu
                  commands={slashCommandMatches}
                  statuses={commandStatuses}
                  highlightedIndex={highlightedCommandIndex}
                  onSelect={selectSlashCommand}
                />
              ) : null}
              {!value.trim() ? (
                <span
                  data-slot="chat-input-placeholder"
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 z-10 text-sm leading-6 text-muted-foreground/70"
                >
                  {resolvedPlaceholder}
                </span>
              ) : null}
              <Textarea
                ref={textareaRef}
                value={value}
                onChange={handleInput}
                onKeyDown={handleKeyDown}
                onCompositionStart={() => { composingRef.current = true }}
                onCompositionEnd={() => { composingRef.current = false }}
                placeholder={resolvedPlaceholder}
                aria-label={resolvedPlaceholder}
                readOnly={isStreaming}
                aria-disabled={isStreaming}
                rows={welcome ? 3 : 1}
                className={cn(
                  "relative z-20 w-full resize-none rounded-none border-0 bg-transparent p-0 text-sm leading-6 placeholder:text-transparent focus-visible:ring-0 read-only:cursor-not-allowed dark:bg-transparent",
                  welcome ? "min-h-[60px]" : "min-h-6",
                )}
                style={{ maxHeight: "120px", overflowY: "auto" }}
              />
            </>
          )}
        </div>
        <div className={welcome ? "mt-auto" : undefined}>
          <ChatModelToolbar
            action={locked ? (
              <Button
                size="icon"
                type="button"
                onClick={onAccessAction}
                disabled={!onAccessAction}
                className="size-8 shrink-0 rounded-full bg-[#EEEEEA] text-muted-foreground hover:bg-[#E2E0DA] hover:text-foreground disabled:opacity-100"
                tooltip={lockedLabel ?? undefined}
              >
                <Lock className="h-3.5 w-3.5" />
              </Button>
            ) : isStreaming ? (
              <Button
                variant="destructive"
                size="icon"
                onClick={onStop}
                className="size-8 shrink-0 rounded-full"
                tooltip="停止生成"
              >
                <Square className="h-3.5 w-3.5" />
              </Button>
            ) : (
              <Button
                size="icon"
                onClick={handleSend}
                disabled={!value.trim() || providerBlocked}
                className="size-8 shrink-0 rounded-full bg-[#566B5F] text-white hover:bg-[#495B51] disabled:bg-[#EEEEEA] disabled:text-muted-foreground"
                tooltip={providerBlockedMessage ?? "发送消息"}
              >
                <Send className="h-3.5 w-3.5" />
              </Button>
            )}
            config={llmConfig}
            onChange={persistLlmConfig}
          />
        </div>
      </div>
    </div>
  )
}
