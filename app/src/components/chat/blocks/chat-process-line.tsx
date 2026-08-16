import { useState, type ReactNode } from "react"
import { AlertTriangle, CheckCircle2, ChevronDown, Circle, Loader2, type LucideIcon } from "lucide-react"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { cn } from "@/lib/utils"

export type ChatProcessStatus = "running" | "completed" | "warning" | "error" | "neutral"

interface ChatProcessLineProps {
  status: ChatProcessStatus
  /** What happened, already in Chinese. Never a raw function name. */
  title: string
  /** Short facts shown after the title, joined with a middot. */
  meta?: (string | null | undefined)[]
  icon?: LucideIcon
  /** Rendered when expanded. Omit when there is nothing worth showing. */
  children?: ReactNode
  defaultOpen?: boolean
}

const STATUS_ICON: Record<ChatProcessStatus, LucideIcon> = {
  running: Loader2,
  completed: CheckCircle2,
  warning: AlertTriangle,
  error: AlertTriangle,
  neutral: Circle,
}

const STATUS_TONE: Record<ChatProcessStatus, string> = {
  running: "text-muted-foreground",
  completed: "text-emerald-600 dark:text-emerald-400",
  warning: "text-amber-600 dark:text-amber-400",
  error: "text-destructive",
  neutral: "text-muted-foreground",
}

function MetaText({ meta }: { meta: ChatProcessLineProps["meta"] }) {
  const parts = (meta ?? []).filter((entry): entry is string => Boolean(entry?.trim()))
  if (parts.length === 0) return null

  return (
    <span className="min-w-0 truncate text-muted-foreground" title={parts.join(" · ")}>
      {parts.join(" · ")}
    </span>
  )
}

/**
 * A process step — a tool call, a thinking pass, a running task. Deliberately
 * frameless so a finished result card next to it reads as the heavier thing.
 */
export function ChatProcessLine({
  status,
  title,
  meta,
  icon,
  children,
  defaultOpen = false,
}: ChatProcessLineProps) {
  const [open, setOpen] = useState(defaultOpen)
  const Icon = icon ?? STATUS_ICON[status]
  const row = (
    <>
      <Icon
        className={cn(
          "size-3.5 shrink-0",
          STATUS_TONE[status],
          status === "running" && !icon && "animate-spin",
        )}
        aria-hidden="true"
      />
      <span className="shrink-0 font-medium text-foreground/80">{title}</span>
      <MetaText meta={meta} />
    </>
  )

  if (!children) {
    return (
      <div
        className="flex w-full items-center gap-2 py-1 text-xs"
        role={status === "error" ? "alert" : "status"}
        aria-live={status === "error" ? "assertive" : "polite"}
      >
        {row}
      </div>
    )
  }

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      role={status === "error" ? "alert" : "status"}
      aria-live={status === "error" ? "assertive" : "polite"}
    >
      <CollapsibleTrigger
        className={cn(
          "flex w-fit max-w-full items-center gap-2 rounded-md py-1 text-left text-xs",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        )}
      >
        {row}
        <ChevronDown
          className={cn(
            "size-3 shrink-0 text-muted-foreground/70 transition-transform",
            open && "rotate-180",
          )}
          aria-hidden="true"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="ml-5 border-l border-border py-1 pl-3 text-[11px] leading-5 text-muted-foreground">
          {children}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
