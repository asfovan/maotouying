import type { MouseEvent } from "react"
import { lazy, Suspense, useCallback, useState } from "react"
import { ErrorBoundary } from "@/components/error-boundary"
import { saveRightPanelCollapsed } from "@/lib/project-store"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import { RightPanelToggle } from "./right-panel-toggle"

interface RightPanelProps {
  width: number
  onResizeStart: (event: MouseEvent<HTMLDivElement>) => void
}

const ChatPanel = lazy(() =>
  import("@/components/chat/chat-panel").then((module) => ({
    default: module.ChatPanel,
  })),
)

export function RightPanel({ width, onResizeStart }: RightPanelProps) {
  const rightPanelCollapsed = useAppStore((s) => s.rightPanelCollapsed)
  const setRightPanelCollapsed = useAppStore((s) => s.setRightPanelCollapsed)
  const [showConversationSidebar, setShowConversationSidebar] = useState(false)

  const handleToggle = useCallback(() => {
    const nextCollapsed = !rightPanelCollapsed
    setRightPanelCollapsed(nextCollapsed)
    void saveRightPanelCollapsed(nextCollapsed)
  }, [rightPanelCollapsed, setRightPanelCollapsed])

  return (
    <div className="flex shrink-0 overflow-hidden">
      <div
        className={cn(
          "relative flex shrink-0 items-center justify-center border-l bg-transparent before:absolute before:inset-y-0 before:left-0 before:w-px before:bg-border before:content-['']",
          rightPanelCollapsed
            ? "w-5"
            : "w-5 cursor-col-resize hover:before:bg-control-pressed active:before:bg-control-pressed"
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
        <div className="flex shrink-0 flex-col overflow-hidden bg-workspace" style={{ width }}>
          <div className="flex items-center justify-between border-b px-3 py-2">
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">AI 办案助手</p>
              <p className="text-xs text-muted-foreground">右侧面板与助手主视图共用同一对话。</p>
            </div>
            <button
              type="button"
              onClick={() => setShowConversationSidebar((value) => !value)}
              className="shrink-0 rounded-md border px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              {showConversationSidebar ? "隐藏历史" : "显示历史"}
            </button>
          </div>
          <div className="min-h-0 flex-1">
            <ErrorBoundary>
              <Suspense
                fallback={
                  <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                    加载中...
                  </div>
                }
              >
                <ChatPanel
                  compact
                  onToggleConversationSidebar={() => setShowConversationSidebar((value) => !value)}
                  showConversationSidebar={showConversationSidebar}
                />
              </Suspense>
            </ErrorBoundary>
          </div>
        </div>
      )}
    </div>
  )
}
