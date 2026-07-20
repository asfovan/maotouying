import { lazy, Suspense, type ReactNode } from "react"
import { WorkflowFrame } from "@/components/workflows/workflow-frame"
import { WorkflowVipGuard } from "@/components/workflows/workflow-vip-guard"
import { getCaseFolderSelectionMessage, matchCaseFolderInfo } from "@/lib/case-folders"
import { relativePath } from "@/lib/path-utils"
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
const SkillsTreeNav = lazy(() =>
  import("@/components/skills/skills-tree-nav").then((module) => ({ default: module.SkillsTreeNav })),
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
const OcrCacheSidebar = lazy(() =>
  import("@/components/ocr-cache/ocr-cache-sidebar").then((module) => ({ default: module.OcrCacheSidebar })),
)
const TimelinePanel = lazy(() =>
  import("@/components/timeline/timeline-panel").then((module) => ({ default: module.TimelinePanel })),
)
const TimelineStatusSidebar = lazy(() =>
  import("@/components/timeline/timeline-status-sidebar").then((module) => ({ default: module.TimelineStatusSidebar })),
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
const DocumentDesensitizationHistorySidebar = lazy(() =>
  import("@/components/document-desensitization/document-desensitization-history-sidebar").then((module) => ({ default: module.DocumentDesensitizationHistorySidebar })),
)
const SearchTopBar = lazy(() =>
  import("@/components/search/search-top-bar").then((module) => ({ default: module.SearchTopBar })),
)
const SearchPanel = lazy(() =>
  import("@/components/search/search-panel").then((module) => ({ default: module.SearchPanel })),
)
const WorkflowsView = lazy(() =>
  import("@/components/workflows/workflows-view").then((module) => ({ default: module.WorkflowsView })),
)
const WorkflowsNav = lazy(() =>
  import("@/components/workflows/workflows-nav").then((module) => ({ default: module.WorkflowsNav })),
)
const AnnouncementsView = lazy(() =>
  import("@/components/announcements/announcements-view").then((module) => ({ default: module.AnnouncementsView })),
)
const CustomerServiceContactNav = lazy(() =>
  import("@/components/announcements/customer-service-contact-nav").then((module) => ({ default: module.CustomerServiceContactNav })),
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
}: {
  sidebar: ReactNode
  children: ReactNode
  sidebarClassName?: string
}) {
  return (
    <div className="flex h-full min-h-0 min-w-0 overflow-hidden">
      <aside className={`${sidebarClassName} min-w-[220px] shrink-0 overflow-hidden border-r border-[#E7E4DB] bg-left-sidebar max-[900px]:hidden`}>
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
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? tabs[0]
  const evidencePreviewFile = useEvidenceBookStore((state) => state.previewFile)
  const setEvidencePreviewFile = useEvidenceBookStore((state) => state.setPreviewFile)
  const timelinePreviewFile = useTimelineEventsStore((state) => state.previewFile)
  const setTimelinePreviewFile = useTimelineEventsStore((state) => state.setPreviewFile)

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
      return (
        <div className="flex h-full min-h-0 flex-col">
          {renderLazyView(<SearchTopBar />)}
          <div className="min-h-0 flex-1">
            <CompatibilityColumns sidebar={<SearchPanel />} sidebarClassName="w-[320px]">
              <div className="flex h-full items-center justify-center p-8 text-center">
                <div className="max-w-md space-y-2">
                  <h2 className="text-lg font-semibold">全文搜索</h2>
                  <p className="text-sm text-muted-foreground">
                    在左侧查看结果；点击结果会打开或激活对应文件标签。
                  </p>
                </div>
              </div>
            </CompatibilityColumns>
          </div>
        </div>
      )
    case "assistant":
      return renderLazyView(<ChatPanel />)
    case "commands":
      return (
        <CompatibilityColumns sidebar={<SkillsTreeNav />}>
          {renderLazyView(<SkillsPanel />)}
        </CompatibilityColumns>
      )
    case "workflows":
      return (
        <CompatibilityColumns sidebar={<WorkflowsNav />}>
          {renderLazyView(<WorkflowsView />)}
        </CompatibilityColumns>
      )
    case "ocr-cache":
      return (
        <CompatibilityColumns sidebar={<OcrCacheSidebar />}>
          {renderLazyView(<OcrCachePanel />)}
        </CompatibilityColumns>
      )
    case "notifications":
      return (
        <CompatibilityColumns sidebar={<CustomerServiceContactNav />} sidebarClassName="w-[300px]">
          {renderLazyView(<AnnouncementsView />)}
        </CompatibilityColumns>
      )
    case "evidence":
      return (
        <CompatibilityColumns
          sidebar={currentCase ? (
            <EvidenceFileList
              casePath={currentCase.path}
              selectedFile={evidencePreviewFile}
              onFileSelect={setEvidencePreviewFile}
            />
          ) : null}
        >
          <WorkflowFrame>
            <WorkflowVipGuard workflowKey="evidence_book">
              {renderLazyView(<EvidenceBookPanel />)}
            </WorkflowVipGuard>
          </WorkflowFrame>
        </CompatibilityColumns>
      )
    case "timeline":
      return (
        <CompatibilityColumns
          sidebar={
            <TimelineStatusSidebar
              selectedFile={timelinePreviewFile}
              onFileSelect={setTimelinePreviewFile}
            />
          }
        >
          <WorkflowFrame>
            <WorkflowVipGuard workflowKey="timeline">
              {renderLazyView(<TimelinePanel />)}
            </WorkflowVipGuard>
          </WorkflowFrame>
        </CompatibilityColumns>
      )
    case "contract-review":
      return (
        <CompatibilityColumns sidebar={<ContractReviewHistorySidebar />}>
          <WorkflowFrame>
            <WorkflowVipGuard workflowKey="contract_review">
              {renderLazyView(<ContractReviewPanel />)}
            </WorkflowVipGuard>
          </WorkflowFrame>
        </CompatibilityColumns>
      )
    case "document-desensitization":
      return (
        <CompatibilityColumns sidebar={<DocumentDesensitizationHistorySidebar />}>
          <WorkflowFrame>
            <WorkflowVipGuard workflowKey="document_desensitization">
              {renderLazyView(<DocumentDesensitizationPanel />)}
            </WorkflowVipGuard>
          </WorkflowFrame>
        </CompatibilityColumns>
      )
    default:
      return null
  }
}
