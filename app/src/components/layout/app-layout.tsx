import { useCallback, useEffect, useRef, useState } from "react"
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  type ResizableGroupRef,
  type ResizableLayout,
} from "@/components/ui/resizable"
import { SearchViewProvider } from "@/components/search/search-view-context"
import { ErrorBoundary } from "@/components/error-boundary"
import { DocumentDesensitizationRunner } from "@/components/document-desensitization/document-desensitization-runner"
import { AnnouncementPoller } from "@/components/layout/announcement-poller"
import { AnnouncementPopup } from "@/components/announcements/announcement-popup"
import {
  queuePanelLayoutStateSave,
  queueWorkspaceSessionSave,
} from "@/lib/project-store"
import { useAppStore } from "@/stores/app-store"
import type { PanelLayoutState, WorkspaceSession } from "@/types/workspace"
import { normalizeWorkspaceCasePath } from "@/lib/workspace-session"
import { ContentArea } from "./content-area"
import { IconSidebar } from "./icon-sidebar"
import { WorkspaceDialogs } from "./workspace-dialogs"
import { WorkspaceFilesPanel } from "./workspace-files-panel"
import { WorkspaceTabs } from "./workspace-tabs"

const LEFT_PANEL_MIN_SIZE = 208
const LEFT_PANEL_COLLAPSED_SIZE = 52
const RIGHT_PANEL_MIN_SIZE = 288
const RIGHT_PANEL_COLLAPSED_SIZE = 0
const CENTER_PANEL_MIN_SIZE = 460
const APP_HORIZONTAL_PADDING = 20
const PANEL_GAPS = 16
const PANEL_COLLAPSE_TRANSITION_MS = 180
const RESPONSIVE_COLLAPSE_WIDTH =
  LEFT_PANEL_MIN_SIZE
  + RIGHT_PANEL_MIN_SIZE
  + CENTER_PANEL_MIN_SIZE
  + APP_HORIZONTAL_PADDING
  + PANEL_GAPS

interface AppLayoutProps {
  onSwitchCase: () => void | Promise<void>
}

function reportPersistenceError(operation: string, error: unknown) {
  console.error(`${operation}:`, error)
}

function createStartupPanelLayout(
  availableWidth: number,
  savedLayout: PanelLayoutState["layout"],
  leftCollapsed: boolean,
  rightCollapsed: boolean,
): ResizableLayout {
  const safeWidth = Math.max(1, availableWidth)
  const left = Math.min(
    100,
    ((leftCollapsed ? LEFT_PANEL_COLLAPSED_SIZE : LEFT_PANEL_MIN_SIZE) / safeWidth) * 100,
  )
  const minimumCenter = (CENTER_PANEL_MIN_SIZE / safeWidth) * 100
  const minimumRight = rightCollapsed ? 0 : (RIGHT_PANEL_MIN_SIZE / safeWidth) * 100
  const maximumRight = Math.max(minimumRight, 100 - left - minimumCenter)
  const restoredRight = rightCollapsed ? 0 : (savedLayout?.right ?? minimumRight)
  const right = rightCollapsed
    ? 0
    : Math.min(maximumRight, Math.max(minimumRight, restoredRight))

  return {
    left,
    center: Math.max(0, 100 - left - right),
    right,
  }
}

export function AppLayout({ onSwitchCase }: AppLayoutProps) {
  const currentCase = useAppStore((state) => state.currentCase)
  const workspacePanes = useAppStore((state) => state.workspacePanes)
  const focusedWorkspacePaneId = useAppStore((state) => state.focusedWorkspacePaneId)
  const workspaceSplitLayout = useAppStore((state) => state.workspaceSplitLayout)
  const workspaceSessionCasePath = useAppStore((state) => state.workspaceSessionCasePath)
  const panelLayoutState = useAppStore((state) => state.panelLayoutState)
  const openWorkspaceView = useAppStore((state) => state.openWorkspaceView)
  const setLeftPanelCollapsed = useAppStore((state) => state.setLeftPanelCollapsed)
  const setRightPanelCollapsed = useAppStore((state) => state.setRightPanelCollapsed)
  const setPanelLayoutState = useAppStore((state) => state.setPanelLayoutState)
  const panelGroupRef = useRef<ResizableGroupRef | null>(null)
  const panelGroupElementRef = useRef<HTMLDivElement | null>(null)
  const [responsiveCollapsed, setResponsiveCollapsed] = useState(
    () => typeof window !== "undefined" && window.innerWidth < RESPONSIVE_COLLAPSE_WIDTH,
  )
  const leftCollapsed = responsiveCollapsed || panelLayoutState.leftCollapsed
  const rightCollapsed = responsiveCollapsed || panelLayoutState.rightCollapsed
  const [keepRightPanelMounted, setKeepRightPanelMounted] = useState(() => !rightCollapsed)
  const [defaultLayout] = useState<ResizableLayout>(() => {
    const groupWidth = typeof window === "undefined"
      ? LEFT_PANEL_MIN_SIZE + CENTER_PANEL_MIN_SIZE + RIGHT_PANEL_MIN_SIZE + PANEL_GAPS
      : window.innerWidth - APP_HORIZONTAL_PADDING
    return createStartupPanelLayout(
      groupWidth - PANEL_GAPS,
      panelLayoutState.layout,
      leftCollapsed,
      rightCollapsed,
    )
  })

  useEffect(() => {
    if (!rightCollapsed) {
      setKeepRightPanelMounted(true)
      return
    }

    const timer = window.setTimeout(() => {
      setKeepRightPanelMounted(false)
    }, PANEL_COLLAPSE_TRANSITION_MS)
    return () => window.clearTimeout(timer)
  }, [rightCollapsed])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault()
        openWorkspaceView("search")
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [openWorkspaceView])

  useEffect(() => {
    const handleResize = () => {
      setResponsiveCollapsed(window.innerWidth < RESPONSIVE_COLLAPSE_WIDTH)
    }
    window.addEventListener("resize", handleResize)
    return () => window.removeEventListener("resize", handleResize)
  }, [])

  useEffect(() => {
    if (responsiveCollapsed) {
      return
    }

    const frame = window.requestAnimationFrame(() => {
      const width = panelGroupElementRef.current?.clientWidth ?? 0
      const availableWidth = Math.max(1, width - PANEL_GAPS)
      const layout = width > 0
        ? createStartupPanelLayout(
            availableWidth,
            panelLayoutState.layout,
            leftCollapsed,
            rightCollapsed,
          )
        : null
      if (layout) {
        panelGroupRef.current?.setLayout({
          left: layout.left,
          center: layout.center,
          right: layout.right,
        })
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [panelLayoutState.leftCollapsed, panelLayoutState.rightCollapsed, responsiveCollapsed])

  useEffect(() => {
    if (!currentCase || !workspaceSessionCasePath) {
      return
    }

    const normalizedCasePath = normalizeWorkspaceCasePath(currentCase.path)
    if (normalizedCasePath !== workspaceSessionCasePath) {
      return
    }

    const session: WorkspaceSession = {
      version: 2,
      panes: workspacePanes,
      focusedPaneId: focusedWorkspacePaneId,
      splitLayout: workspaceSplitLayout,
    }
    void queueWorkspaceSessionSave(currentCase.path, session).catch((error) => {
      reportPersistenceError("保存工作区标签失败", error)
    })
  }, [currentCase, focusedWorkspacePaneId, workspacePanes, workspaceSessionCasePath, workspaceSplitLayout])

  const persistPanelState = useCallback((state: PanelLayoutState) => {
    setPanelLayoutState(state)
    void queuePanelLayoutStateSave(state).catch((error) => {
      reportPersistenceError("保存面板布局失败", error)
    })
  }, [setPanelLayoutState])

  const handleLayoutChanged = useCallback((layout: ResizableLayout, meta: { isUserInteraction: boolean }) => {
    if (!meta.isUserInteraction) {
      return
    }

    persistPanelState({
      version: 1,
      layout: {
        left: layout.left ?? 0,
        center: layout.center ?? 0,
        right: layout.right ?? 0,
      },
      leftCollapsed: panelLayoutState.leftCollapsed,
      rightCollapsed: panelLayoutState.rightCollapsed,
    })
  }, [panelLayoutState.leftCollapsed, panelLayoutState.rightCollapsed, persistPanelState])

  const handleToggleLeft = useCallback(() => {
    if (responsiveCollapsed) {
      return
    }
    const nextCollapsed = !panelLayoutState.leftCollapsed
    setLeftPanelCollapsed(nextCollapsed)
    persistPanelState({ ...panelLayoutState, leftCollapsed: nextCollapsed })
  }, [panelLayoutState, persistPanelState, responsiveCollapsed, setLeftPanelCollapsed])

  const handleToggleRight = useCallback(() => {
    if (responsiveCollapsed) {
      return
    }
    const nextCollapsed = !panelLayoutState.rightCollapsed
    setRightPanelCollapsed(nextCollapsed)
    persistPanelState({ ...panelLayoutState, rightCollapsed: nextCollapsed })
  }, [panelLayoutState, persistPanelState, responsiveCollapsed, setRightPanelCollapsed])

  const showRightPanelContent = !rightCollapsed || keepRightPanelMounted
  return (
    <div className="h-screen min-w-0 overflow-hidden bg-[#F2EEE6] p-[10px] text-foreground">
      <DocumentDesensitizationRunner />
      <AnnouncementPoller />
      <AnnouncementPopup />
      <WorkspaceDialogs />

      <ResizablePanelGroup
        id="main-workspace-panels"
        groupRef={panelGroupRef}
        elementRef={panelGroupElementRef}
        orientation="horizontal"
        defaultLayout={defaultLayout}
        resizeTargetMinimumSize={{ fine: 6, coarse: 24 }}
        onLayoutChanged={handleLayoutChanged}
        style={{ overflow: "visible" }}
        className="workspace-card-panel-group min-w-0"
      >
        <ResizablePanel
          id="left"
          defaultSize={leftCollapsed ? LEFT_PANEL_COLLAPSED_SIZE : LEFT_PANEL_MIN_SIZE}
          minSize={leftCollapsed ? LEFT_PANEL_COLLAPSED_SIZE : LEFT_PANEL_MIN_SIZE}
          maxSize={leftCollapsed ? LEFT_PANEL_COLLAPSED_SIZE : 320}
          groupResizeBehavior="preserve-pixel-size"
          className="workspace-floating-panel min-w-0 overflow-hidden rounded-[18px] bg-left-sidebar"
        >
          <IconSidebar collapsed={leftCollapsed} />
        </ResizablePanel>

        <ResizableHandle
          aria-label="调整左侧菜单宽度"
          className="w-2 shrink-0 bg-transparent after:w-full"
        />

        <ResizablePanel
          id="center"
          minSize={CENTER_PANEL_MIN_SIZE}
          className="workspace-floating-panel min-w-0 overflow-hidden rounded-[18px] bg-parent-tab"
        >
          <SearchViewProvider>
            <WorkspaceTabs
              leftCollapsed={leftCollapsed}
              leftToggleDisabled={responsiveCollapsed}
              onToggleLeft={handleToggleLeft}
              rightCollapsed={rightCollapsed}
              rightToggleDisabled={responsiveCollapsed}
              onToggleRight={handleToggleRight}
              onSwitchCase={onSwitchCase}
            >
              {(paneId, tabId) => (
                <div className="h-full min-h-0 min-w-0 overflow-hidden">
                  <ErrorBoundary>
                    <ContentArea paneId={paneId} tabId={tabId} />
                  </ErrorBoundary>
                </div>
              )}
            </WorkspaceTabs>
          </SearchViewProvider>
        </ResizablePanel>

        <ResizableHandle
          aria-label="调整案件文件宽度"
          disabled={rightCollapsed}
          className={`shrink-0 bg-transparent transition-[width,opacity] duration-200 ease-out motion-reduce:transition-none ${
            rightCollapsed
              ? "w-0 opacity-0 after:hidden"
              : "w-2 opacity-100 after:w-full"
          }`}
        />

        <ResizablePanel
          id="right"
          defaultSize={rightCollapsed ? RIGHT_PANEL_COLLAPSED_SIZE : RIGHT_PANEL_MIN_SIZE}
          minSize={rightCollapsed ? RIGHT_PANEL_COLLAPSED_SIZE : RIGHT_PANEL_MIN_SIZE}
          maxSize={rightCollapsed ? RIGHT_PANEL_COLLAPSED_SIZE : 420}
          groupResizeBehavior="preserve-pixel-size"
          className={!showRightPanelContent
            ? "min-w-0 overflow-hidden rounded-[18px] border-0 bg-transparent"
            : "workspace-floating-panel min-w-0 overflow-hidden rounded-[18px] bg-file-tree"}
        >
          {showRightPanelContent ? <WorkspaceFilesPanel /> : null}
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  )
}
