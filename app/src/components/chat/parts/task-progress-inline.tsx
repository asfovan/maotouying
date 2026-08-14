import type { MessagePart } from "@/lib/message-parts"
import { cn } from "@/lib/utils"

interface TaskProgressInlineProps {
  part: Extract<MessagePart, { type: "task_progress" }>
}

export function TaskProgressInline({ part }: TaskProgressInlineProps) {
  // A finished task already reports itself twice — once on the tool process
  // line and once on its result card — so the completed bar is pure repetition.
  if (part.status === "done") return null

  const ratio = Math.min(Math.max(part.progressRatio, 0), 1)

  return (
    <div className="py-1 text-xs">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 truncate font-medium text-foreground/80">{part.label}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">{Math.round(ratio * 100)}%</span>
      </div>
      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-border">
        <div
          className={cn(
            "h-full rounded-full transition-[width]",
            part.status === "error" ? "bg-destructive" : "bg-primary",
          )}
          style={{ width: `${ratio * 100}%` }}
        />
      </div>
    </div>
  )
}
