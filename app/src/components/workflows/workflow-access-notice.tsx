import { CircleOff, Crown, Loader2, LogIn, RefreshCw, WifiOff } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { WorkflowActionDecision } from "@/lib/workflow-authorization"
import { useAppStore } from "@/stores/app-store"
import { useAuthStore } from "@/stores/auth-store"

interface WorkflowAccessNoticeProps {
  decision: WorkflowActionDecision
  className?: string
}

export function WorkflowAccessNotice({
  decision,
  className,
}: WorkflowAccessNoticeProps) {
  const setActiveView = useAppStore((state) => state.setActiveView)
  const setAccountTab = useAppStore((state) => state.setAccountTab)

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
      case "vip-required":
        return {
          icon: Crown,
          iconClassName: "text-amber-700 dark:text-amber-300",
          actionLabel: "查看会员",
          onAction: () => {
            setActiveView("account")
            setAccountTab("membership")
          },
        }
      case "verification-required":
        return {
          icon: WifiOff,
          iconClassName: "text-orange-700 dark:text-orange-300",
          actionLabel: "联网验证",
          onAction: () => void useAuthStore.getState().refreshUser(),
        }
      case "disabled":
        return {
          icon: CircleOff,
          iconClassName: "text-muted-foreground",
        }
      case "pending-verification":
        return {
          icon: Loader2,
          iconClassName: "animate-spin text-muted-foreground",
        }
    }
  })()
  const Icon = meta.icon
  const actionLabel = "actionLabel" in meta ? meta.actionLabel : undefined
  const onAction = "onAction" in meta ? meta.onAction : undefined

  return (
    <div
      role="status"
      className={cn(
        "flex shrink-0 items-start gap-2.5 border-b border-[var(--skill-border)] bg-amber-50/70 px-4 py-2.5 text-amber-950 dark:bg-amber-950/20 dark:text-amber-100 sm:px-6",
        className,
      )}
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", meta.iconClassName)} aria-hidden="true" />
      <div className="min-w-0 flex-1 text-xs leading-5">
        <span className="font-medium">{decision.message}</span>
        <span className="ml-1 text-current/75">{decision.hint}</span>
      </div>
      {actionLabel && onAction ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 shrink-0 rounded-full px-3 text-[11px]"
          onClick={onAction}
        >
          {decision.reason === "verification-required" ? (
            <RefreshCw className="size-3.5" aria-hidden="true" />
          ) : null}
          {actionLabel}
        </Button>
      ) : null}
    </div>
  )
}
