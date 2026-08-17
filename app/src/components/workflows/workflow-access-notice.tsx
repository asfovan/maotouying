import { CircleOff, Loader2, LogIn, WifiOff } from "lucide-react"
import { cn } from "@/lib/utils"
import type { WorkflowActionDecision } from "@/lib/workflow-authorization"

interface WorkflowAccessNoticeProps {
  decision: WorkflowActionDecision
  className?: string
}

export function WorkflowAccessNotice({
  decision,
  className,
}: WorkflowAccessNoticeProps) {
  if (decision.allowed) {
    return null
  }

  const meta = (() => {
    switch (decision.reason) {
      case "login-required":
        return {
          icon: LogIn,
          iconClassName: "text-muted-foreground",
        }
      case "disabled":
        return {
          icon: CircleOff,
          iconClassName: "text-muted-foreground",
        }
      case "catalog-loading":
        return {
          icon: Loader2,
          iconClassName: "animate-spin text-muted-foreground",
        }
      case "catalog-unavailable":
        return {
          icon: WifiOff,
          iconClassName: "text-orange-700 dark:text-orange-300",
        }
    }
  })()
  const Icon = meta.icon

  return (
    <div
      role="status"
      className={cn(
        "flex shrink-0 items-center gap-2.5 border-b border-[var(--skill-border)] bg-amber-50/70 px-4 py-2.5 text-amber-950 dark:bg-amber-950/20 dark:text-amber-100 sm:px-6",
        className,
      )}
    >
      <Icon className={cn("size-4 shrink-0", meta.iconClassName)} aria-hidden="true" />
      <div className="min-w-0 flex-1 text-xs leading-5">
        <span className="font-medium">{decision.message}</span>
        <span className="ml-1 text-current/75">{decision.hint}</span>
      </div>
    </div>
  )
}
