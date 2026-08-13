import { Button } from "@/components/ui/button"
import { useMemo, useRef, type ReactNode } from "react"
import { List } from "lucide-react"
import { ContextUsageRing } from "@/components/chat/context-usage-ring"
import { LlmModelSelector } from "@/components/llm/llm-model-selector"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { deriveChatContextUsage } from "@/lib/chat-context-usage"
import type { ChatContextBudget } from "@/lib/llm-context-budget"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import type { LlmConfig } from "@/stores/app-store"
import { useChatStore } from "@/stores/chat-store"

interface ChatModelToolbarProps {
  action?: ReactNode
  config: LlmConfig
  onChange: (nextConfig: LlmConfig) => void
}

interface ToolbarIconButtonProps {
  active?: boolean
  ariaLabel: string
  children: ReactNode
  onClick: () => void
  tooltip: string
}

function ToolbarIconButton({
  active,
  ariaLabel,
  children,
  onClick,
  tooltip,
}: ToolbarIconButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button unstyled
            variant="ghost"
            type="button"
            aria-label={ariaLabel}
            aria-pressed={active}
            onClick={onClick}
            className={cn(
              "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active
                ? "bg-control-pressed text-foreground hover:bg-control-pressed"
                : "text-muted-foreground hover:bg-surface-hover hover:text-foreground",
            )}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  )
}

export function ChatModelToolbar({
  action,
  config,
  onChange,
}: ChatModelToolbarProps) {
  const chatMentionMultiSelect = useAppStore((state) => state.chatMentionMultiSelect)
  const setChatMentionMultiSelect = useAppStore((state) => state.setChatMentionMultiSelect)
  const activeConversationId = useChatStore((state) => state.activeConversationId)
  const allMessages = useChatStore((state) => state.messages)
  const isStreaming = useChatStore((state) => state.isStreaming)
  const { selectedProvider, selectedModel, maxInputContextTokens } = config

  // Recomputing walks the whole history through the tool-result budget, so the
  // last value is held while a turn streams and refreshed once it settles.
  const lastBudgetRef = useRef<ChatContextBudget | null>(null)
  const contextBudget = useMemo(() => {
    if (isStreaming && lastBudgetRef.current) {
      return lastBudgetRef.current
    }
    const activeMessages = activeConversationId
      ? allMessages.filter((message) => message.conversationId === activeConversationId)
      : []
    const budget = deriveChatContextUsage(activeMessages, {
      selectedProvider,
      selectedModel,
      maxInputContextTokens,
    })
    lastBudgetRef.current = budget
    return budget
  }, [
    isStreaming,
    activeConversationId,
    allMessages,
    selectedProvider,
    selectedModel,
    maxInputContextTokens,
  ])

  return (
    <LlmModelSelector
      className="mt-3 min-w-0 flex-nowrap pt-1"
      config={config}
      onChange={onChange}
      trailingContent={
        <div className="ml-auto inline-flex shrink-0 items-center gap-1">
          <ContextUsageRing
            usageRatio={contextBudget.usageRatio}
            estimatedInputTokens={contextBudget.estimatedInputTokens}
            effectiveInputTokens={contextBudget.effectiveInputTokens}
          />

          <ToolbarIconButton
            active={chatMentionMultiSelect}
            ariaLabel={chatMentionMultiSelect ? "关闭多选引用" : "开启多选引用"}
            onClick={() => setChatMentionMultiSelect(!chatMentionMultiSelect)}
            tooltip="开启后，可以引用多个文件"
          >
            <List className="h-3.5 w-3.5" />
          </ToolbarIconButton>

          {action}
        </div>
      }
    />
  )
}
