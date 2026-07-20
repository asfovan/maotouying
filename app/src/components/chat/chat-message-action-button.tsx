import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { LucideIcon } from "lucide-react"

interface ChatMessageActionButtonProps {
  icon: LucideIcon
  label: string
  onClick: () => void
  title?: string
  iconOnly?: boolean
  tooltip?: string
  className?: string
  tabIndex?: number
  ariaHidden?: boolean
}

export function ChatMessageActionButton({
  icon: Icon,
  label,
  onClick,
  title,
  iconOnly = false,
  tooltip,
  className,
  tabIndex,
  ariaHidden,
}: ChatMessageActionButtonProps) {
  const buttonClassName = cn(
    "inline-flex h-6 items-center rounded text-[11px] leading-none text-muted-foreground transition-colors hover:bg-muted hover:text-emphasis",
    iconOnly ? "w-6 justify-center" : "gap-1 px-2",
    className,
  )

  return (
    <Button unstyled
      variant="ghost"
      type="button"
      onClick={onClick}
      className={buttonClassName}
      aria-label={tooltip ?? title ?? label}
      aria-hidden={ariaHidden}
      tabIndex={tabIndex}
      tooltip={tooltip ?? title ?? (iconOnly ? label : undefined)}
    >
      <Icon className="h-3 w-3" />
      {!iconOnly && label}
    </Button>
  )
}
