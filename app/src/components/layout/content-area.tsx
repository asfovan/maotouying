import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react"
import { PanelLeftOpen } from "lucide-react"
import { Button } from "@/components/ui/button"
import { getCaseFolderSelectionMessage, matchCaseFolderInfo } from "@/lib/case-folders"
import { relativePath } from "@/lib/path-utils"
import { cn } from "@/lib/utils"
import { workspaceEditorInstanceId } from "@/lib/workspace-session"
import { useAppStore } from "@/stores/app-store"
import { useEvidenceBookStore } from "@/stores/evidence-book-store"
import { useTimelineEventsStore } from "@/stores/timeline-events-store"
import type { WorkspacePaneId } from "@/types/workspace"

const MarkdownEditor = lazy(() =>
  import("@/components/editor/markdown-editor").then((module) => ({
    default: module.MarkdownEditor,
  })),
)
const DraftEditor = lazy(() =>
  import("@/components/draft/draft-editor").then((module) => ({
    default: module.DraftEditor,
  })),
)
const ChatPanel = lazy(() =>
  import("@/components/chat/chat-panel").then((module) => ({ default: module.ChatPanel })),
)
const CaseOverview = lazy(() =>
  import("@/components/case/case-overview").then((module) => ({ default: module.CaseOverview })),
)
const SkillsPanel = lazy(() =>
  import("@/components/skills/skills-panel").then((module) => ({ default: module.SkillsPanel })),
)
const PreviewPanel = lazy(() =>
  import("@/components/layout/preview-panel").then((module) => ({ default: module.PreviewPanel })),
)
const EvidenceBookPanel = lazy(() =>
  import("@/components/evidence/evidence-book-panel").then((module) => ({ default: module.EvidenceBookPanel })),
)
const EvidenceFileList = lazy(() =>
  import("@/components/evidence/evidence-file-list").then((module) => ({ default: module.EvidenceFileList })),
)
const OcrCachePanel = lazy(() =>
  import("@/components/ocr-cache/ocr-cache-panel").then((module) => ({ default: module.OcrCachePanel })),
)
const TimelinePanel = lazy(() =>
  import("@/components/timeline/timeline-panel").then((module) => ({ default: module.TimelinePanel })),
)
const TimelineFileList = lazy(() =>
  import("@/components/timeline/timeline-file-list").then((module) => ({ default: module.TimelineFileList })),
)
const ContractReviewPanel = lazy(() =>
  import("@/components/contract-review/contract-review-panel").then((module) => ({ default: module.ContractReviewPanel })),
)
const ContractReviewHistorySidebar = lazy(() =>
  import("@/components/contract-review/contract-review-history-sidebar").then((module) => ({ default: module.ContractReviewHistorySidebar })),
)
const DocumentDesensitizationPanel = lazy(() =>
  import("@/components/document-desensitization/document-desensitization-panel").then((module) => ({ default: module.DocumentDesensitizationPanel })),
)
const SearchPanel = lazy(() =>
  import("@/components/search/search-panel").then((module) => ({ default: module.SearchPanel })),
)
const LegalSearchPanel = lazy(() =>
  import("@/components/pkulaw/legal-search-panel").then((module) => ({ default: module.LegalSearchPanel })),
)
const WorkflowsView = lazy(() =>
  import("@/components/workflows/workflows-view").then((module) => ({ default: module.WorkflowsView })),
)
const AnnouncementsView = lazy(() =>
  import("@/components/announcements/announcements-view").then((module) => ({ default: module.AnnouncementsView })),
)

function renderLoadingState() {
  return (
    <div className="flex h-full items-center justify-center p-8 text-sm text-muted-foreground">
      加载中...
    </div>
  )
}

function renderLazyView(content: ReactNode) {
  return <Suspense fallback={renderLoadingState()}>{content}</Suspense>
}

function CompatibilityColumns({
  sidebar,
  children,
  sidebarClassName = "w-[260px]",
  sidebarCollapsed = false,
  sidebarId,
  compact = false,
  onCompactOverlayDismiss,
}: {
  sidebar: ReactNode
  children: ReactNode
  sidebarClassName?: string
  sidebarCollapsed?: boolean
  sidebarId?: string
  compact?: boolean
  onCompactOverlayDismiss?: () => void
}) {
  return (
    <div className="relative flex h-full min-h-0 min-w-0 overflow-hidden">
      {compact && !sidebarCollapsed && onCompactOverlayDismiss ? (
        <Button
          unstyled
          type="button"
          className="absolute inset-0 z-20 bg-transparent"
          onClick={onCompactOverlayDismiss}
          aria-label="关闭侧栏"
        />
      ) : null}
      <aside
        id={sidebarId}
        aria-hidden={sidebarCollapsed}
        inert={sidebarCollapsed ? true : undefined}
        className={cn(
          "shrink-0 overflow-hidden border-r border-[#E7E4DB] bg-left-sidebar opacity-100 transition-[width,min-width,opacity,border-color] duration-200 ease-out motion-reduce:transition-none",
          !sidebarCollapsed && ["min-w-[220px]", sidebarClassName],
          compact && !sidebarCollapsed && "absolute inset-y-0 left-0 z-30 shadow-[8px_0_24px_rgb(37_38_34/12%)]",
          sidebarCollapsed && "pointer-events-none w-0 min-w-0 border-transparent opacity-0",
        )}
      >
        {renderLazyView(sidebar)}
      </aside>
      <div className="min-w-0 flex-1 overflow-hidden">{children}</div>
    </div>
  )
}

export function ContentArea({
  paneId,
  tabId,
}: {
  paneId: WorkspacePaneId
  tabId: string
}) {
  const currentCase = useAppStore((state) => state.currentCase)
  const activeTab = useAppStore((state) => {
    const pane = state.workspacePanes.find((item) => item.id === paneId)
    return pane?.tabs.find((tab) => tab.id === tabId) ?? pane?.tabs[0]
  })
  const evidencePreviewFile = useEvidenceBookStore((state) => state.previewFile)
  const setEvidencePreviewFile = useEvidenceBookStore((state) => state.setPreviewFile)
  const timelinePreviewFile = useTimelineEventsStore((state) => state.previewFile)
  const setTimelinePreviewFile = useTimelineEventsStore((state) => state.setPreviewFile)
  const [evidenceFilesCollapsed, setEvidenceFilesCollapsed] = useState(false)
  const [timelineFilesCollapsed, setTimelineFilesCollapsed] = useState(false)
  const [contractReviewHistoryCollapsed, setContractReviewHistoryCollapsed] = useState(false)
  const [compactEvidenceFilesExpanded, setCompactEvidenceFilesExpanded] = useState(false)
  const [compactTimelineFilesExpanded, setCompactTimelineFilesExpanded] = useState(false)
  const [compactContractHistoryExpanded, setCompactContractHistoryExpanded] = useState(false)
  const [compactPane, setCompactPane] = useState(false)
  const paneElementRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const element = paneElementRef.current
    if (!element || typeof ResizeObserver === "undefined") {
      return
    }
    const update = () => setCompactPane(element.clientWidth < 560)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!compactPane) {
      setCompactEvidenceFilesExpanded(false)
      setCompactTimelineFilesExpanded(false)
      setCompactContractHistoryExpanded(false)
    }
  }, [compactPane])

  const effectiveEvidenceFilesCollapsed = compactPane
    ? !compactEvidenceFilesExpanded
    : evidenceFilesCollapsed
  const effectiveTimelineFilesCollapsed = compactPane
    ? !compactTimelineFilesExpanded
    : timelineFilesCollapsed
  const effectiveContractReviewHistoryCollapsed = compactPane
    ? !compactContractHistoryExpanded
    : contractReviewHistoryCollapsed

  function renderFileWorkspace(filePath: string) {
    const relativeSelectedPath = currentCase ? relativePath(currentCase.path, filePath) : null
    const matchedFolder = matchCaseFolderInfo(relativeSelectedPath)
    const selectedDirectoryMessage = getCaseFolderSelectionMessage(relativeSelectedPath)
    const isEditableTextFile =
      Boolean(relativeSelectedPath)
      && Boolean(matchedFolder?.editable)
      && /\.(md|txt)$/i.test(filePath)

    if (!relativeSelectedPath) {
      return (
        <div className="flex h-full items-center justify-center p-8 text-center">
          <div className="max-w-md space-y-2">
            <h2 className="text-lg font-semibold">文件不属于当前案件</h2>
            <p className="text-sm text-muted-foreground">
              该标签已失效，请关闭后从右侧案件文件重新打开。
            </p>
          </div>
        </div>
      )
    }

    if (selectedDirectoryMessage) {
      return (
        <div className="flex h-full items-center justify-center p-8 text-sm text-muted-foreground">
          {selectedDirectoryMessage.description}
        </div>
      )
    }

    if (isEditableTextFile && matchedFolder?.relativePath === "drafts") {
      return renderLazyView(
        <DraftEditor
          key={`${paneId}:${filePath}`}
          filePath={filePath}
          editorInstanceId={workspaceEditorInstanceId(paneId, tabId)}
        />,
      )
    }
    if (isEditableTextFile) {
      return renderLazyView(
        <MarkdownEditor
          key={`${paneId}:${filePath}`}
          filePath={filePath}
          editorInstanceId={workspaceEditorInstanceId(paneId, tabId)}
        />,
      )
    }
    return renderLazyView(
      <PreviewPanel
        key={`${paneId}:${filePath}`}
        paneId={paneId}
        tabId={tabId}
        filePath={filePath}
      />,
    )
  }

  function renderActiveWorkspace() {
    if (!activeTab) {
      return renderLoadingState()
    }
    if (activeTab.type === "file") {
      return renderFileWorkspace(activeTab.path)
    }

    switch (activeTab.view) {
    case "overview":
      return renderLazyView(<CaseOverview />)
    case "search":
      return renderLazyView(<SearchPanel instanceId={paneId} compact={compactPane} />)
    case "legal-search":
      return renderLazyView(<LegalSearchPanel compact={compactPane} />)
    case "assistant":
      return renderLazyView(<ChatPanel />)
    case "commands":
      return renderLazyView(<SkillsPanel />)
    case "workflows":
      return renderLazyView(<WorkflowsView />)
    case "ocr-cache":
      return renderLazyView(<OcrCachePanel />)
    case "notifications":
      return renderLazyView(<AnnouncementsView />)
    case "evidence":
      return (
        <CompatibilityColumns
          sidebarId={`${paneId}-evidence-file-sidebar`}
          sidebarCollapsed={effectiveEvidenceFilesCollapsed}
          compact={compactPane}
          onCompactOverlayDismiss={() => setCompactEvidenceFilesExpanded(false)}
          sidebar={currentCase ? (
            <EvidenceFileList
              casePath={currentCase.path}
              selectedFile={evidencePreviewFile}
              onFileSelect={setEvidencePreviewFile}
            />
          ) : null}
        >
          {renderLazyView(
            <EvidenceBookPanel
              evidenceFilesCollapsed={effectiveEvidenceFilesCollapsed}
              evidenceFilesSidebarId={`${paneId}-evidence-file-sidebar`}
              onToggleEvidenceFiles={() => {
                if (compactPane) {
                  setCompactEvidenceFilesExpanded((expanded) => !expanded)
                } else {
                  setEvidenceFilesCollapsed((collapsed) => !collapsed)
                }
              }}
            />,
          )}
        </CompatibilityColumns>
      )
    case "timeline":
      return (
        <CompatibilityColumns
          sidebarId={`${paneId}-timeline-file-sidebar`}
          sidebarCollapsed={effectiveTimelineFilesCollapsed}
          compact={compactPane}
          onCompactOverlayDismiss={() => setCompactTimelineFilesExpanded(false)}
          sidebar={currentCase ? (
            <TimelineFileList
              casePath={currentCase.path}
              selectedFile={timelinePreviewFile}
              onFileSelect={setTimelinePreviewFile}
            />
          ) : null}
        >
          {renderLazyView(
            <TimelinePanel
              timelineFilesCollapsed={effectiveTimelineFilesCollapsed}
              timelineFilesSidebarId={`${paneId}-timeline-file-sidebar`}
              onToggleTimelineFiles={() => {
                if (compactPane) {
                  setCompactTimelineFilesExpanded((expanded) => !expanded)
                } else {
                  setTimelineFilesCollapsed((collapsed) => !collapsed)
                }
              }}
            />,
          )}
        </CompatibilityColumns>
      )
    case "contract-review":
      return (
        <CompatibilityColumns
          sidebarId={`${paneId}-contract-review-history-sidebar`}
          sidebarCollapsed={effectiveContractReviewHistoryCollapsed}
          compact={compactPane}
          onCompactOverlayDismiss={() => setCompactContractHistoryExpanded(false)}
          sidebar={(
            <ContractReviewHistorySidebar
              sidebarId={`${paneId}-contract-review-history-sidebar`}
              onToggleCollapsed={() => {
                if (compactPane) {
                  setCompactContractHistoryExpanded(false)
                } else {
                  setContractReviewHistoryCollapsed((collapsed) => !collapsed)
                }
              }}
            />
          )}
        >
          <div className="relative h-full min-h-0">
            {effectiveContractReviewHistoryCollapsed ? (
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                className="absolute left-0 top-2 z-20 rounded-l-none rounded-r-full border-l-0 bg-[#FAF9F5] text-muted-foreground shadow-none hover:bg-[#EEEEEA] hover:text-foreground"
                onClick={() => {
                  if (compactPane) {
                    setCompactContractHistoryExpanded(true)
                  } else {
                    setContractReviewHistoryCollapsed(false)
                  }
                }}
                aria-controls={`${paneId}-contract-review-history-sidebar`}
                aria-expanded="false"
                aria-label="展开审查历史"
                tooltip="展开审查历史"
                tooltipSide="right"
              >
                <PanelLeftOpen className="size-4" aria-hidden="true" />
              </Button>
            ) : null}
            {renderLazyView(<ContractReviewPanel />)}
          </div>
        </CompatibilityColumns>
      )
    case "document-desensitization":
      return renderLazyView(<DocumentDesensitizationPanel />)
    default:
      return null
    }
  }

  return (
    <div ref={paneElementRef} className="h-full min-h-0 min-w-0 overflow-hidden">
      {renderActiveWorkspace()}
    </div>
  )
}
