import { List } from "lucide-react"
import { LlmModelSelector } from "@/components/llm/llm-model-selector"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import type { LlmConfig } from "@/stores/app-store"

interface ChatModelToolbarProps {
  config: LlmConfig
  onChange: (nextConfig: LlmConfig) => void
}

export function ChatModelToolbar({ config, onChange }: ChatModelToolbarProps) {
  const chatMentionMultiSelect = useAppStore((state) => state.chatMentionMultiSelect)
  const setChatMentionMultiSelect = useAppStore((state) => state.setChatMentionMultiSelect)

  return (
    <LlmModelSelector
      className="mt-2 border-t pt-2"
      config={config}
      onChange={onChange}
      trailingContent={
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={chatMentionMultiSelect ? "关闭多选引用" : "开启多选引用"}
                aria-pressed={chatMentionMultiSelect}
                onClick={() => setChatMentionMultiSelect(!chatMentionMultiSelect)}
                className={cn(
                  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  chatMentionMultiSelect
                    ? "text-emerald-500 hover:text-emerald-600"
                    : "text-muted-foreground hover:text-foreground",
                )}
              />
            }
          >
            <List className="h-3.5 w-3.5" />
          </TooltipTrigger>
          <TooltipContent>开启后，可以引用多个文件</TooltipContent>
        </Tooltip>
      }
    />
  )
}
