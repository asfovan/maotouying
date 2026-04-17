import { ChevronLeft, ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"

interface RightPanelToggleProps {
  collapsed: boolean
  onToggle: () => void
  className?: string
}

export function RightPanelToggle({
  collapsed,
  onToggle,
  className,
}: RightPanelToggleProps) {
  return (
    <button
      type="button"
      aria-label={collapsed ? "展开 AI 助手面板" : "折叠 AI 助手面板"}
      onMouseDown={(event) => {
        event.stopPropagation()
      }}
      onClick={onToggle}
      className={cn(
        "rounded-full border bg-background p-1 text-muted-foreground shadow-sm transition-colors hover:text-foreground",
        className
      )}
    >
      {collapsed ? <ChevronLeft className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
    </button>
  )
}
