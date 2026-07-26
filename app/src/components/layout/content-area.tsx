import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react"
import { Bot, Maximize2, PanelLeftOpen } from "lucide-react"
import type { ConversationSidebarLayoutState } from "@/components/chat/chat-panel"
import { Button } from "@/components/ui/button"
import { getCaseFolderSelectionMessage, matchCaseFolderInfo } from "@/lib/case-folders"
import { restoreAssistantWindowFromMain } from "@/lib/assistant-window"
import {
  normalizeAssistantWindowLayoutState,
  type AssistantWindowLayoutState,
} from "@/lib/assistant-window-layout"
import { relativePath } from "@/lib/path-utils"
import {
  loadAssistantWindowLayoutState,
  queueAssistantWindowLayoutStateSave,
} from "@/lib/project-store"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import { useEvidenceBookStore } from "@/stores/evidence-book-store"
import { useTimelineEventsStore } from "@/stores/timeline-events-store"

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

function FloatingAssistantPlaceholder() {
  return (
    <div className="flex h-full items-center justify-center bg-[#FAF9F5] p-8 text-center">
      <div className="flex max-w-sm flex-col items-center">
        <div className="flex size-12 items-center justify-center rounded-2xl bg-[#E8EFEA] text-[#3F6252]">
          <Bot className="size-5" aria-hidden="true" />
        </div>
        <h2 className="mt-4 text-base font-semibold text-foreground">AI 助手已在浮动窗口打开</h2>
        <p className="mt-2 text-xs leading-5 text-muted-foreground">
          为避免两处同时编辑同一对话，主窗口暂时停用聊天内容。
        </p>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          如需缩小至主窗口，直接关闭浮动窗口即可。
        </p>
        <Button
          type="button"
          variant="outline"
          className="mt-5 bg-white shadow-sm"
          onClick={() => void restoreAssistantWindowFromMain()}
        >
          <Maximize2 className="size-4" aria-hidden="true" />
          聚焦浮动窗口
        </Button>
      </div>
    </div>
  )
}

function CompatibilityColumns({
  sidebar,
  children,
  sidebarClassName = "w-[260px]",
  sidebarCollapsed = false,
  sidebarId,
}: {
  sidebar: ReactNode
  children: ReactNode
  sidebarClassName?: string
  sidebarCollapsed?: boolean
  sidebarId?: string
}) {
  return (
    <div className="flex h-full min-h-0 min-w-0 overflow-hidden">
      <aside
        id={sidebarId}
        aria-hidden={sidebarCollapsed}
        inert={sidebarCollapsed ? true : undefined}
        className={cn(
          "shrink-0 overflow-hidden border-r border-[#E7E4DB] bg-left-sidebar opacity-100 transition-[width,min-width,opacity,border-color] duration-200 ease-out motion-reduce:transition-none max-[900px]:hidden",
          !sidebarCollapsed && ["min-w-[220px]", sidebarClassName],
          sidebarCollapsed && "pointer-events-none w-0 min-w-0 border-transparent opacity-0",
        )}
      >
        {renderLazyView(sidebar)}
      </aside>
      <div className="min-w-0 flex-1 overflow-hidden">{children}</div>
    </div>
  )
}

export function ContentArea() {
  const currentCase = useAppStore((state) => state.currentCase)
  const tabs = useAppStore((state) => state.workspaceTabs)
  const activeTabId = useAppStore((state) => state.activeWorkspaceTabId)
  const assistantWindowFloating = useAppStore((state) => state.assistantWindowFloating)
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? tabs[0]
  const evidencePreviewFile = useEvidenceBookStore((state) => state.previewFile)
  const setEvidencePreviewFile = useEvidenceBookStore((state) => state.setPreviewFile)
  const timelinePreviewFile = useTimelineEventsStore((state) => state.previewFile)
  const setTimelinePreviewFile = useTimelineEventsStore((state) => state.setPreviewFile)
  const [evidenceFilesCollapsed, setEvidenceFilesCollapsed] = useState(false)
  const [timelineFilesCollapsed, setTimelineFilesCollapsed] = useState(false)
  const [contractReviewHistoryCollapsed, setContractReviewHistoryCollapsed] = useState(false)
  const [assistantWindowLayout, setAssistantWindowLayout] = useState<AssistantWindowLayoutState>(
    () => normalizeAssistantWindowLayoutState(null),
  )

  useEffect(() => {
    if (assistantWindowFloating) {
      return
    }

    let disposed = false
    void loadAssistantWindowLayoutState()
      .then((layout) => {
        if (!disposed) {
          setAssistantWindowLayout(layout)
        }
      })
      .catch((layoutError) => {
        console.error("加载助手历史栏布局失败:", layoutError)
      })
    return () => {
      disposed = true
    }
  }, [assistantWindowFloating])

  const handleAssistantHistoryLayoutChange = useCallback((
    next: ConversationSidebarLayoutState,
  ) => {
    const normalized = normalizeAssistantWindowLayoutState({
      historySidebarWidth: next.width,
      historySidebarCollapsed: next.collapsed,
    })
    setAssistantWindowLayout(normalized)
    void queueAssistantWindowLayoutStateSave(normalized).catch((layoutError) => {
      console.error("保存助手历史栏布局失败:", layoutError)
    })
  }, [])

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
      return renderLazyView(<DraftEditor key={filePath} filePath={filePath} />)
    }
    if (isEditableTextFile) {
      return renderLazyView(<MarkdownEditor key={filePath} filePath={filePath} />)
    }
    return renderLazyView(<PreviewPanel key={filePath} filePath={filePath} />)
  }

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
      return renderLazyView(<SearchPanel />)
    case "assistant":
      if (assistantWindowFloating) {
        return <FloatingAssistantPlaceholder />
      }
      return renderLazyView(
        <ChatPanel
          conversationSidebarLayout={{
            width: assistantWindowLayout.historySidebarWidth,
            collapsed: assistantWindowLayout.historySidebarCollapsed,
            onChange: handleAssistantHistoryLayoutChange,
          }}
        />,
      )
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
          sidebarId="evidence-file-sidebar"
          sidebarCollapsed={evidenceFilesCollapsed}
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
              evidenceFilesCollapsed={evidenceFilesCollapsed}
              onToggleEvidenceFiles={() => setEvidenceFilesCollapsed((collapsed) => !collapsed)}
            />,
          )}
        </CompatibilityColumns>
      )
    case "timeline":
      return (
        <CompatibilityColumns
          sidebarId="timeline-file-sidebar"
          sidebarCollapsed={timelineFilesCollapsed}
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
              timelineFilesCollapsed={timelineFilesCollapsed}
              onToggleTimelineFiles={() => setTimelineFilesCollapsed((collapsed) => !collapsed)}
            />,
          )}
        </CompatibilityColumns>
      )
    case "contract-review":
      return (
        <CompatibilityColumns
          sidebarId="contract-review-history-sidebar"
          sidebarCollapsed={contractReviewHistoryCollapsed}
          sidebar={(
            <ContractReviewHistorySidebar
              onToggleCollapsed={() => setContractReviewHistoryCollapsed((collapsed) => !collapsed)}
            />
          )}
        >
          <div className="relative h-full min-h-0">
            {contractReviewHistoryCollapsed ? (
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                className="absolute left-0 top-2 z-20 rounded-l-none rounded-r-full border-l-0 bg-[#FAF9F5] text-muted-foreground shadow-none hover:bg-[#EEEEEA] hover:text-foreground"
                onClick={() => setContractReviewHistoryCollapsed(false)}
                aria-controls="contract-review-history-sidebar"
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
