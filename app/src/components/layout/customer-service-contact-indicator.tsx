import { useState } from "react"
import { ChevronDown, LoaderCircle, MessagesSquare } from "lucide-react"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { MarkdownContentRenderer } from "@/components/markdown/markdown-content-renderer"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { usePublicSettings } from "@/hooks/use-public-settings"
import { cn } from "@/lib/utils"

export function CustomerServiceContactIndicator({ collapsed }: { collapsed: boolean }) {
  const { data, isLoading, error } = usePublicSettings()
  const [expanded, setExpanded] = useState(true)
  const contactInfo = typeof data?.contact_info === "string" ? data.contact_info.trim() : ""

  if (collapsed) {
    return (
      <div className="flex h-10 shrink-0 items-center justify-center">
        <Tooltip>
          <TooltipTrigger
            className="flex size-10 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground"
            aria-label="交流群"
          >
            <MessagesSquare className="size-5" aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent side="right">交流群</TooltipContent>
        </Tooltip>
      </div>
    )
  }

  return (
    <Collapsible
      open={expanded}
      onOpenChange={setExpanded}
      className="mb-1 w-full shrink-0 rounded-md border border-[#E4DDD1] bg-[#F2EEE6] p-1 dark:border-border dark:bg-muted"
    >
      <CollapsibleTrigger className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-muted-foreground transition-colors hover:text-foreground">
        <MessagesSquare className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">交流群</span>
        {isLoading && !data ? (
          <LoaderCircle className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
        ) : (
          <ChevronDown
            className={cn("size-3.5 shrink-0 transition-transform", expanded && "rotate-180")}
            aria-hidden="true"
          />
        )}
      </CollapsibleTrigger>

      <CollapsibleContent>
        <div className="max-h-40 overflow-y-auto px-1 pb-1 pt-0.5">
          <div className="rounded-lg bg-white/45 px-2 py-2 text-[11px] leading-5 text-muted-foreground dark:bg-background/25">
            {isLoading && !data ? (
              <div className="flex items-center gap-2">
                <LoaderCircle className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
                正在加载
              </div>
            ) : contactInfo ? (
              <div className="min-w-0 [&>div]:space-y-2 [&>div]:text-[11px] [&>div]:leading-5 [&_a]:break-all [&_h1]:text-sm [&_h2]:text-xs [&_h3]:text-xs [&_img]:h-auto [&_img]:max-w-full [&_p]:leading-5 [&_pre]:overflow-x-auto [&_pre]:p-2 [&_table]:text-[10px]">
                <MarkdownContentRenderer content={contactInfo} />
              </div>
            ) : (
              <p className="break-words leading-5">
                {error ? `无法加载交流群：${error}` : "暂未配置交流群"}
              </p>
            )}
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
