import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import type { LucideIcon } from "lucide-react"

interface ChatMessageActionButtonProps {
  icon: LucideIcon
  label: string
  onClick: () => void
  title?: string
  iconOnly?: boolean
  tooltip?: string
}

export function ChatMessageActionButton({
  icon: Icon,
  label,
  onClick,
  title,
  iconOnly = false,
  tooltip,
}: ChatMessageActionButtonProps) {
  const buttonClassName = cn(
    "inline-flex items-center rounded text-[11px] text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary",
    iconOnly ? "h-6 w-6 justify-center" : "gap-1 px-2 py-0.5",
  )

  const button = (
    <button
      type="button"
      onClick={onClick}
      className={buttonClassName}
      aria-label={tooltip ?? title ?? label}
      title={tooltip ? undefined : (title ?? label)}
    >
      <Icon className="h-3 w-3" />
      {!iconOnly && label}
    </button>
  )

  if (!tooltip) {
    return button
  }

  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  )
}
