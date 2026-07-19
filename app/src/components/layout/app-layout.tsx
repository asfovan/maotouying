import { useCallback, useEffect, useRef, useState } from "react"
import { saveLeftPanelCollapsed } from "@/lib/project-store"
import { useAppStore } from "@/stores/app-store"
import { listDirectory } from "@/commands/fs"
import { normalizePath } from "@/lib/path-utils"
import { SearchViewProvider } from "@/components/search/search-view-context"
import { IconSidebar } from "./icon-sidebar"
import { SidebarPanel } from "./sidebar-panel"
import { ContentArea } from "./content-area"
import { RightPanel } from "./right-panel"
import { ErrorBoundary } from "@/components/error-boundary"
import { DocumentDesensitizationRunner } from "@/components/document-desensitization/document-desensitization-runner"
import { AnnouncementPoller } from "@/components/layout/announcement-poller"
import { AnnouncementPopup } from "@/components/announcements/announcement-popup"

interface AppLayoutProps {
  onSwitchCase: () => void
}

export function AppLayout({ onSwitchCase }: AppLayoutProps) {
  const currentCase = useAppStore((s) => s.currentCase)
  const activeView = useAppStore((s) => s.activeView)
  const leftPanelCollapsed = useAppStore((s) => s.leftPanelCollapsed)
  const setLeftPanelCollapsed = useAppStore((s) => s.setLeftPanelCollapsed)
  const setFileTree = useAppStore((s) => s.setFileTree)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const [leftWidth, setLeftWidth] = useState(220)
  const [rightWidth, setRightWidth] = useState(520)
  const isDraggingLeft = useRef(false)
  const isDraggingRight = useRef(false)
  const containerRef = useRef<HTMLDivElement>(null)

  const loadFileTree = useCallback(async () => {
    if (!currentCase) return
    try {
      const tree = await listDirectory(normalizePath(currentCase.path))
      setFileTree(tree)
    } catch (err) {
      console.error("Failed to load file tree:", err)
    }
  }, [currentCase, setFileTree])

  useEffect(() => {
    loadFileTree()
  }, [loadFileTree])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault()
        setActiveView("search")
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [setActiveView])

  const startDrag = useCallback(
    (side: "left" | "right") => (e: React.MouseEvent) => {
      e.preventDefault()
      if (side === "left") isDraggingLeft.current = true
      else isDraggingRight.current = true
      document.body.style.cursor = "col-resize"
      document.body.style.userSelect = "none"
      document.body.dataset.panelResizing = "true"

      const handleMouseMove = (e: MouseEvent) => {
        if (!containerRef.current) return
        const rect = containerRef.current.getBoundingClientRect()

        if (isDraggingLeft.current) {
          const newWidth = e.clientX - rect.left
          // Hard cap: 150 to 400px
          setLeftWidth(Math.max(150, Math.min(400, newWidth)))
        }
        if (isDraggingRight.current) {
          const newWidth = rect.right - e.clientX
          // Hard cap: 250 to 50% of container
          setRightWidth(Math.max(250, Math.min(rect.width * 0.5, newWidth)))
        }
      }

      const handleMouseUp = () => {
        isDraggingLeft.current = false
        isDraggingRight.current = false
        document.body.style.cursor = ""
        document.body.style.userSelect = ""
        delete document.body.dataset.panelResizing
        document.removeEventListener("mousemove", handleMouseMove)
        document.removeEventListener("mouseup", handleMouseUp)
      }

      document.addEventListener("mousemove", handleMouseMove)
      document.addEventListener("mouseup", handleMouseUp)
    },
    []
  )

  const showLeftPanel = activeView !== "assistant"
  const showCollapsibleLeftPanel = showLeftPanel && !leftPanelCollapsed
  const showRightPanel =
    activeView !== "assistant" &&
    activeView !== "settings" &&
    activeView !== "contract-review" &&
    activeView !== "document-desensitization"

  const handleToggleLeftPanel = useCallback(() => {
    const nextCollapsed = !leftPanelCollapsed
    setLeftPanelCollapsed(nextCollapsed)
    void saveLeftPanelCollapsed(nextCollapsed)
  }, [leftPanelCollapsed, setLeftPanelCollapsed])

  return (
    <div className="flex h-screen bg-app-canvas text-foreground">
      <DocumentDesensitizationRunner />
      <AnnouncementPoller />
      <AnnouncementPopup />
      <IconSidebar
        onSwitchCase={onSwitchCase}
        onToggleLeftPanel={handleToggleLeftPanel}
      />
      <div ref={containerRef} className="flex min-w-0 flex-1 overflow-hidden">
        <SearchViewProvider>
          {showCollapsibleLeftPanel && (
            <>
              <div
                className="flex shrink-0 flex-col overflow-hidden border-r bg-left-sidebar"
                style={{ width: leftWidth }}
              >
                <SidebarPanel />
              </div>
              <div
                className="relative w-1.5 shrink-0 cursor-col-resize bg-transparent before:absolute before:inset-y-0 before:left-1/2 before:w-px before:-translate-x-1/2 before:bg-border before:content-[''] hover:before:bg-control-pressed active:before:bg-control-pressed"
                onMouseDown={startDrag("left")}
              />
            </>
          )}

          <div className="min-w-0 flex-1 overflow-hidden bg-workspace">
            <ErrorBoundary>
              <ContentArea />
            </ErrorBoundary>
          </div>

          {showRightPanel && <RightPanel width={rightWidth} onResizeStart={startDrag("right")} />}
        </SearchViewProvider>
      </div>
    </div>
  )
}
