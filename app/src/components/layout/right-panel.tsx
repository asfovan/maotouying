import type { MouseEvent } from "react"
import { useCallback } from "react"
import { ChatPanel } from "@/components/chat/chat-panel"
import { ErrorBoundary } from "@/components/error-boundary"
import { saveRightPanelCollapsed } from "@/lib/project-store"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import { RightPanelToggle } from "./right-panel-toggle"

interface RightPanelProps {
  width: number
  onResizeStart: (event: MouseEvent<HTMLDivElement>) => void
}

export function RightPanel({ width, onResizeStart }: RightPanelProps) {
  const rightPanelCollapsed = useAppStore((s) => s.rightPanelCollapsed)
  const setRightPanelCollapsed = useAppStore((s) => s.setRightPanelCollapsed)

  const handleToggle = useCallback(() => {
    const nextCollapsed = !rightPanelCollapsed
    setRightPanelCollapsed(nextCollapsed)
    void saveRightPanelCollapsed(nextCollapsed)
  }, [rightPanelCollapsed, setRightPanelCollapsed])

  return (
    <div className="flex shrink-0 overflow-hidden">
      <div
        className={cn(
          "relative flex shrink-0 items-center justify-center border-l",
          rightPanelCollapsed
            ? "w-5 bg-muted/20"
            : "w-5 cursor-col-resize bg-border/40 transition-colors hover:bg-primary/15 active:bg-primary/20"
        )}
        onMouseDown={rightPanelCollapsed ? undefined : onResizeStart}
      >
        <RightPanelToggle
          collapsed={rightPanelCollapsed}
          onToggle={handleToggle}
          className="absolute"
        />
      </div>

      {!rightPanelCollapsed && (
        <div className="flex shrink-0 flex-col overflow-hidden bg-background" style={{ width }}>
          <ErrorBoundary>
            <ChatPanel compact />
          </ErrorBoundary>
        </div>
      )}
    </div>
  )
}
