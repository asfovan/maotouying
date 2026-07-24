import type { ComponentProps } from "react"
import type { LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

interface EvidenceActionIconButtonProps {
  icon: LucideIcon
  label: string
  onClick: () => void
  disabled?: boolean
  disabledReason?: string
  variant?: ComponentProps<typeof Button>["variant"]
  className?: string
  side?: ComponentProps<typeof Button>["tooltipSide"]
}

export function EvidenceActionIconButton({
  icon: Icon,
  label,
  onClick,
  disabled = false,
  disabledReason,
  variant = "outline",
  className,
  side = "top",
}: EvidenceActionIconButtonProps) {
  return (
    <Button
      type="button"
      variant={variant}
      size="icon-sm"
      className={cn(
        "size-7 rounded-full border-transparent bg-transparent text-[var(--skill-muted-foreground)] shadow-none hover:bg-[var(--skill-muted)] hover:text-[var(--skill-foreground)]",
        variant === "destructive" && "text-destructive hover:bg-destructive/10 hover:text-destructive",
        className,
      )}
      aria-label={label}
      tooltip={disabled && disabledReason ? disabledReason : label}
      tooltipSide={side}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon className="size-3.5" aria-hidden="true" />
    </Button>
  )
}
