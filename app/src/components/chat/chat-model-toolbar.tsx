import { Button } from "@/components/ui/button"
import type { ReactNode } from "react"
import { History, List, MessageSquarePlus } from "lucide-react"
import { LlmModelSelector } from "@/components/llm/llm-model-selector"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import type { LlmConfig } from "@/stores/app-store"

interface ChatModelToolbarProps {
  action?: ReactNode
  config: LlmConfig
  onChange: (nextConfig: LlmConfig) => void
  conversationSidebarVisible?: boolean
  onCreateConversation?: () => void
  onToggleConversationSidebar?: () => void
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
  conversationSidebarVisible,
  onChange,
  onCreateConversation,
  onToggleConversationSidebar,
}: ChatModelToolbarProps) {
  const chatMentionMultiSelect = useAppStore((state) => state.chatMentionMultiSelect)
  const setChatMentionMultiSelect = useAppStore((state) => state.setChatMentionMultiSelect)

  return (
    <LlmModelSelector
      className="mt-3 min-w-0 flex-nowrap pt-1"
      config={config}
      onChange={onChange}
      trailingContent={
        <div className="ml-auto inline-flex shrink-0 items-center gap-1">
          <ToolbarIconButton
            active={chatMentionMultiSelect}
            ariaLabel={chatMentionMultiSelect ? "关闭多选引用" : "开启多选引用"}
            onClick={() => setChatMentionMultiSelect(!chatMentionMultiSelect)}
            tooltip="开启后，可以引用多个文件"
          >
            <List className="h-3.5 w-3.5" />
          </ToolbarIconButton>

          {onToggleConversationSidebar ? (
            <ToolbarIconButton
              active={conversationSidebarVisible}
              ariaLabel={conversationSidebarVisible ? "隐藏历史对话" : "显示历史对话"}
              onClick={onToggleConversationSidebar}
              tooltip="历史对话"
            >
              <History className="h-3.5 w-3.5" />
            </ToolbarIconButton>
          ) : null}

          {onCreateConversation ? (
            <ToolbarIconButton
              ariaLabel="新对话"
              onClick={onCreateConversation}
              tooltip="新对话"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
            </ToolbarIconButton>
          ) : null}

          {action}
        </div>
      }
    />
  )
}
