import type { MessagePart } from "@/lib/message-parts"

interface TaskProgressInlineProps {
  part: Extract<MessagePart, { type: "task_progress" }>
}

export function TaskProgressInline({ part }: TaskProgressInlineProps) {
  const ratio = Math.min(Math.max(part.progressRatio, 0), 1)

  return (
    <div className="rounded-md border bg-[#EEEEEA] px-3 py-2 text-xs dark:bg-muted">
      <div className="flex items-center justify-between gap-3">
        <span className="font-medium text-foreground">{part.label}</span>
        <span className="text-muted-foreground">{Math.round(ratio * 100)}%</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#D6D3CC] dark:bg-background">
        <div
          className={`h-full rounded-full ${
            part.status === "error" ? "bg-destructive" : "bg-primary"
          }`}
          style={{ width: `${ratio * 100}%` }}
        />
      </div>
    </div>
  )
}
