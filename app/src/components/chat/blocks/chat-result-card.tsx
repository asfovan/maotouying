import type { ReactNode } from "react"
import { AlertTriangle, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

export type ChatResultTone = "default" | "error"

interface ChatResultCardProps {
  icon: LucideIcon
  /** What was produced, already in Chinese. */
  title: string
  /** Right side of the header — a Badge, a count, a duration. */
  headerMeta?: ReactNode
  /** One line under the title for provenance or a summary. */
  subtitle?: ReactNode
  children?: ReactNode
  /** Buttons; always rendered bottom-right, after the body. */
  actions?: ReactNode
  tone?: ChatResultTone
  className?: string
}

/**
 * A produced artifact — a draft, a timeline, a review. One shell for every
 * card in the chat stream so results stay distinguishable from process noise.
 * Actions live at the bottom right, whether there is one or three of them.
 */
export function ChatResultCard({
  icon,
  title,
  headerMeta,
  subtitle,
  children,
  actions,
  tone = "default",
  className,
}: ChatResultCardProps) {
  const isError = tone === "error"
  const Icon = isError ? AlertTriangle : icon

  return (
    <div
      className={cn(
        "rounded-lg border p-3 shadow-sm",
        isError ? "border-destructive/30 bg-destructive/5" : "border-border bg-muted",
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Icon
            className={cn("size-4 shrink-0", isError ? "text-destructive" : "text-emphasis")}
            aria-hidden="true"
          />
          <span
            className={cn(
              "truncate text-sm font-medium",
              isError ? "text-destructive" : "text-foreground",
            )}
          >
            {title}
          </span>
        </div>
        {headerMeta ? <div className="flex shrink-0 items-center gap-1.5">{headerMeta}</div> : null}
      </div>

      {subtitle ? (
        <div className="mt-1 text-xs leading-5 text-muted-foreground">{subtitle}</div>
      ) : null}

      {children ? <div className="mt-2 text-sm">{children}</div> : null}

      {actions ? (
        <div className="mt-3 flex flex-wrap justify-end gap-2">{actions}</div>
      ) : null}
    </div>
  )
}
