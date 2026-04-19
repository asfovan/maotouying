import type { ComponentProps } from "react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

interface TruncatedTextTooltipProps {
  text: string
  tooltipText?: string
  className?: string
  tooltipClassName?: string
  side?: ComponentProps<typeof TooltipContent>["side"]
  align?: ComponentProps<typeof TooltipContent>["align"]
}

export function TruncatedTextTooltip({
  text,
  tooltipText,
  className,
  tooltipClassName,
  side = "top",
  align = "center",
}: TruncatedTextTooltipProps) {
  return (
    <Tooltip>
      <TooltipTrigger render={<div />} className={cn("min-w-0 truncate", className)}>
        {text}
      </TooltipTrigger>
      <TooltipContent
        side={side}
        align={align}
        className={cn("block max-w-sm whitespace-normal break-all", tooltipClassName)}
      >
        {tooltipText ?? text}
      </TooltipContent>
    </Tooltip>
  )
}
