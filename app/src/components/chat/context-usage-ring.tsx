import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { CHAT_COMPACTION_TRIGGER_RATIO } from "@/lib/llm-context-budget"
import { cn } from "@/lib/utils"

interface ContextUsageRingProps {
  usageRatio: number
  estimatedInputTokens: number
  effectiveInputTokens: number
}

export interface ContextUsageDescription {
  remainingPercent: number
  remainingRatio: number
  label: string
  detail: string
  compactionHint: string | null
  tone: string
}

const RADIUS = 6
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

/**
 * Tone is picked from the rounded percentage rather than the raw ratio so the
 * colour never disagrees with the number the tooltip shows.
 */
export function describeContextUsage(
  usageRatio: number,
  estimatedInputTokens: number,
  effectiveInputTokens: number,
): ContextUsageDescription {
  const clampedUsage = Math.min(Math.max(usageRatio, 0), 1)
  const remainingRatio = 1 - clampedUsage
  const remainingPercent = Math.round(remainingRatio * 100)

  return {
    remainingPercent,
    remainingRatio,
    label: `上下文剩余 ${remainingPercent}%`,
    detail: `已用 ${Math.round(estimatedInputTokens).toLocaleString()} / ${Math.round(effectiveInputTokens).toLocaleString()}`,
    compactionHint: clampedUsage >= CHAT_COMPACTION_TRIGGER_RATIO
      ? "继续对话将自动压缩较早历史"
      : null,
    tone: remainingPercent < 20
      ? "text-destructive"
      : remainingPercent < 50
        ? "text-amber-600"
        : "text-muted-foreground",
  }
}

export function ContextUsageRing({
  usageRatio,
  estimatedInputTokens,
  effectiveInputTokens,
}: ContextUsageRingProps) {
  const usage = describeContextUsage(usageRatio, estimatedInputTokens, effectiveInputTokens)

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            tabIndex={0}
            role="img"
            aria-label={usage.label}
            className={cn(
              "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              usage.tone,
            )}
          />
        }
      >
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden="true">
          <circle
            cx="8"
            cy="8"
            r={RADIUS}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            className="opacity-20"
          />
          <circle
            cx="8"
            cy="8"
            r={RADIUS}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={`${usage.remainingRatio * CIRCUMFERENCE} ${CIRCUMFERENCE}`}
            transform="rotate(-90 8 8)"
          />
        </svg>
      </TooltipTrigger>
      <TooltipContent>
        <div className="space-y-0.5">
          <p>{usage.label}</p>
          <p className="tabular-nums opacity-80">{usage.detail}</p>
          {usage.compactionHint ? <p className="opacity-80">{usage.compactionHint}</p> : null}
        </div>
      </TooltipContent>
    </Tooltip>
  )
}
