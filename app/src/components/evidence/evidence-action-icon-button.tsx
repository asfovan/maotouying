import type { ComponentProps } from "react"
import type { LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

interface EvidenceActionIconButtonProps {
  icon: LucideIcon
  label: string
  onClick: () => void
  disabled?: boolean
  variant?: ComponentProps<typeof Button>["variant"]
  className?: string
  side?: ComponentProps<typeof Button>["tooltipSide"]
}

export function EvidenceActionIconButton({
  icon: Icon,
  label,
  onClick,
  disabled = false,
  variant = "outline",
  className,
  side = "top",
}: EvidenceActionIconButtonProps) {
  return (
    <Button
      type="button"
      variant={variant}
      size="icon-sm"
      className={cn("h-7 w-7", className)}
      aria-label={label}
      tooltip={label}
      tooltipSide={side}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon className="h-3.5 w-3.5" />
    </Button>
  )
}
