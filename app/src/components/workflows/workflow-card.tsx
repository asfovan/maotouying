import { Button } from "@/components/ui/button"
import { Lock } from "lucide-react"
import { cn } from "@/lib/utils"
import type { WorkflowConfig } from "@/lib/api/workflows"
import type { WorkflowMeta } from "@/lib/workflow-meta"

interface WorkflowCardProps {
  meta: WorkflowMeta
  config: WorkflowConfig
  locked: boolean
  onEnter: () => void
}

export function WorkflowCard({ meta, config, locked, onEnter }: WorkflowCardProps) {
  const Icon = meta.icon

  return (
    <Button unstyled
      variant="ghost"
      type="button"
      onClick={onEnter}
      className={cn(
        "group relative flex flex-col items-start gap-3 rounded-lg border bg-card p-5 text-left transition-all",
        "hover:border-primary/40 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        locked && "opacity-90",
      )}
    >
      {locked ? (
        <span className="absolute right-3 top-3 inline-flex size-6 items-center justify-center rounded-full bg-amber-100 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400">
          <Lock className="h-3.5 w-3.5" />
        </span>
      ) : null}

      <div className="flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-emphasis">
          <Icon className="h-5 w-5" />
        </span>
        <h3 className="text-base font-semibold">{meta.title}</h3>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {config.official ? <CardTag variant="default">官方出品</CardTag> : null}
        {config.is_free ? (
          <CardTag variant="success">免费</CardTag>
        ) : config.vip_only ? (
          <CardTag variant="vip">VIP</CardTag>
        ) : null}
        {config.triggerable_in_chat ? (
          <CardTag variant="muted">可在聊天中触发</CardTag>
        ) : null}
      </div>

      <p className="text-sm leading-6 text-muted-foreground">{meta.description}</p>
    </Button>
  )
}

type CardTagVariant = "default" | "success" | "vip" | "muted"

const TAG_STYLES: Record<CardTagVariant, string> = {
  default: "bg-muted text-emphasis",
  success: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400",
  vip: "bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400",
  muted: "bg-muted text-muted-foreground",
}

function CardTag({
  variant,
  children,
}: {
  variant: CardTagVariant
  children: React.ReactNode
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium",
        TAG_STYLES[variant],
      )}
    >
      {children}
    </span>
  )
}
