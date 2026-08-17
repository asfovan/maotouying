import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { WorkflowConfig } from "@/lib/api/workflows"
import type { WorkflowMeta } from "@/lib/workflow-meta"
import { getWorkflowChatCommandByKey } from "@/lib/chat-slash-commands"

export type WorkflowCardState =
  | "available"
  | "disabled"
  | "pending"
  | "expired"

interface WorkflowCardProps {
  meta: WorkflowMeta
  config: WorkflowConfig
  state: WorkflowCardState
  onEnter: () => void
}

type RestrictedWorkflowCardState = Exclude<WorkflowCardState, "available">

const STATE_LABELS: Record<RestrictedWorkflowCardState, string> = {
  disabled: "已停用",
  pending: "待验证",
  expired: "需联网验证",
}

const STATE_STYLES: Record<RestrictedWorkflowCardState, string> = {
  disabled: "bg-muted text-muted-foreground",
  pending: "bg-muted text-muted-foreground",
  expired: "bg-orange-100 text-orange-700 dark:bg-orange-500/10 dark:text-orange-300",
}

export function WorkflowCard({ meta, config, state, onEnter }: WorkflowCardProps) {
  const Icon = meta.icon
  // 目录关闭聊天触发后,卡片也不再宣传斜杠命令。
  const chatCommand = config.triggerable_in_chat && config.enabled !== false
    ? getWorkflowChatCommandByKey(config.key)
    : undefined

  return (
    <article
      className={cn(
        "flex h-[170px] w-full min-w-0 flex-col rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] p-4 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] transition-[border-color,box-shadow] hover:border-[var(--skill-accent)]/25 hover:shadow-[0_8px_24px_rgb(31_38_33_/_7%)]",
        state === "disabled" && "opacity-70",
      )}
    >
      <div className="flex min-w-0 items-start gap-3">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--skill-icon-surface)] text-[var(--skill-icon)]">
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-start gap-3">
            <h3 className="min-w-0 flex-1 truncate text-[15px] font-semibold leading-6 text-[var(--skill-foreground)]">
              {meta.title}
            </h3>
            {state !== "available" ? (
              <span className={cn("shrink-0 rounded-lg px-2 py-1 text-[9px] font-medium leading-4", STATE_STYLES[state])}>
                {STATE_LABELS[state]}
              </span>
            ) : null}
          </div>
          <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-[var(--skill-muted-foreground)]">
            {meta.description}
          </p>
        </div>
      </div>

      <div className="mt-auto flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--skill-border)] pt-3">
        <p className="min-w-0 truncate text-xs text-[var(--skill-muted-foreground)]">
          {config.official ? "官方" : "扩展"}
          <span className="px-1.5 text-[var(--skill-border-strong)]" aria-hidden="true">·</span>
          {chatCommand ? `聊天命令 ${chatCommand.command}` : "独立工作流"}
        </p>

        <Button
          type="button"
          className="ml-auto h-8 shrink-0 rounded-full bg-[var(--skill-accent)] px-4 text-xs text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
          onClick={onEnter}
        >
          进入
        </Button>
      </div>
    </article>
  )
}
