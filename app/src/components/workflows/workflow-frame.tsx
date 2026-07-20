import { Button } from "@/components/ui/button"
import { ChevronLeft } from "lucide-react"
import { useAppStore } from "@/stores/app-store"

interface WorkflowFrameProps {
  children: React.ReactNode
}

export function WorkflowFrame({ children }: WorkflowFrameProps) {
  const setActiveView = useAppStore((s) => s.setActiveView)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center border-b bg-background/95 px-2 py-1.5">
        <Button unstyled
          variant="ghost"
          type="button"
          onClick={() => setActiveView("workflows")}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          <span>返回工作流</span>
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
    </div>
  )
}
