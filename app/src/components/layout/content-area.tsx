import { lazy, Suspense, type ReactNode } from "react"
import { CircleAlert } from "lucide-react"
import { WorkflowFrame } from "@/components/workflows/workflow-frame"
import { WorkflowVipGuard } from "@/components/workflows/workflow-vip-guard"
import { getCaseFolderSelectionMessage, matchCaseFolderInfo } from "@/lib/case-folders"
import { relativePath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import type { FileNode } from "@/types/case"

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
  import("@/components/chat/chat-panel").then((module) => ({
    default: module.ChatPanel,
  })),
)
const CaseOverview = lazy(() =>
  import("@/components/case/case-overview").then((module) => ({
    default: module.CaseOverview,
  })),
)
const SkillsPanel = lazy(() =>
  import("@/components/skills/skills-panel").then((module) => ({
    default: module.SkillsPanel,
  })),
)
const PreviewPanel = lazy(() =>
  import("@/components/layout/preview-panel").then((module) => ({
    default: module.PreviewPanel,
  })),
)
const EvidenceBookPanel = lazy(() =>
  import("@/components/evidence/evidence-book-panel").then((module) => ({
    default: module.EvidenceBookPanel,
  })),
)
const OcrCachePanel = lazy(() =>
  import("@/components/ocr-cache/ocr-cache-panel").then((module) => ({
    default: module.OcrCachePanel,
  })),
)
const TimelinePanel = lazy(() =>
  import("@/components/timeline/timeline-panel").then((module) => ({
    default: module.TimelinePanel,
  })),
)
const SettingsView = lazy(() =>
  import("@/components/settings/settings-view").then((module) => ({
    default: module.SettingsView,
  })),
)
const AccountView = lazy(() =>
  import("@/components/account/account-view").then((module) => ({
    default: module.AccountView,
  })),
)
const PermissionsPanel = lazy(() =>
  import("@/components/settings/permissions-panel").then((module) => ({
    default: module.PermissionsPanel,
  })),
)
const SettingsAboutView = lazy(() =>
  import("@/components/settings/settings-about").then((module) => ({
    default: module.SettingsAboutView,
  })),
)
const ContractReviewPanel = lazy(() =>
  import("@/components/contract-review/contract-review-panel").then((module) => ({
    default: module.ContractReviewPanel,
  })),
)
const DocumentDesensitizationPanel = lazy(() =>
  import("@/components/document-desensitization/document-desensitization-panel").then((module) => ({
    default: module.DocumentDesensitizationPanel,
  })),
)
const SearchTopBar = lazy(() =>
  import("@/components/search/search-top-bar").then((module) => ({
    default: module.SearchTopBar,
  })),
)
const WorkflowsView = lazy(() =>
  import("@/components/workflows/workflows-view").then((module) => ({
    default: module.WorkflowsView,
  })),
)
const AnnouncementsView = lazy(() =>
  import("@/components/announcements/announcements-view").then((module) => ({
    default: module.AnnouncementsView,
  })),
)

function findNodeByPath(nodes: FileNode[], targetPath: string): FileNode | null {
  for (const node of nodes) {
    if (node.path === targetPath) {
      return node
    }

    if (node.children?.length) {
      const nested = findNodeByPath(node.children, targetPath)
      if (nested) {
        return nested
      }
    }
  }

  return null
}

export function ContentArea() {
  const activeView = useAppStore((s) => s.activeView)
  const currentCase = useAppStore((s) => s.currentCase)
  const selectedFile = useAppStore((s) => s.selectedFile)
  const fileTree = useAppStore((s) => s.fileTree)
  const settingsSection = useAppStore((s) => s.settingsSection)

  const relativeSelectedPath =
    currentCase && selectedFile ? relativePath(currentCase.path, selectedFile) : null
  const matchedFolder = matchCaseFolderInfo(relativeSelectedPath)
  const selectedDirectoryMessage = getCaseFolderSelectionMessage(relativeSelectedPath)
  const selectedNode = selectedFile ? findNodeByPath(fileTree, selectedFile) : null
  const selectedDirectory = Boolean(selectedNode?.is_dir)
  const isEditableTextFile =
    Boolean(relativeSelectedPath) &&
    !selectedDirectory &&
    Boolean(matchedFolder?.editable) &&
    /\.(md|txt)$/i.test(selectedFile ?? "")

  function renderEmptyWorkspace(emptyTitle: string, emptyDescription: string) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="max-w-md space-y-3 text-center">
          <h2 className="text-xl font-semibold">{emptyTitle}</h2>
          <p className="text-sm text-muted-foreground">{emptyDescription}</p>
        </div>
      </div>
    )
  }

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

  function renderSelectedDirectoryState() {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="max-w-md space-y-3 text-center">
          <h2 className="text-xl font-semibold">已选文件夹</h2>
          {selectedDirectoryMessage ? (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">
                {selectedDirectoryMessage.description}
              </p>
              {selectedDirectoryMessage.notice ? (
                <div className="flex items-center justify-center gap-1.5 text-sm text-zinc-600 dark:text-zinc-400">
                  <CircleAlert className="h-4 w-4 shrink-0" />
                  <span>{selectedDirectoryMessage.notice}</span>
                </div>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              当前选中的是文件夹，请切换到技能视图运行目录技能，或选择具体文件进行预览。
            </p>
          )}
        </div>
      </div>
    )
  }

  function renderFileWorkspaceBody(emptyTitle: string, emptyDescription: string) {
    if (!selectedFile) {
      return renderEmptyWorkspace(emptyTitle, emptyDescription)
    }

    if (selectedDirectory) {
      return renderSelectedDirectoryState()
    }

    if (isEditableTextFile && matchedFolder?.relativePath === "drafts") {
      return renderLazyView(<DraftEditor filePath={selectedFile} />)
    }

    if (isEditableTextFile) {
      return renderLazyView(<MarkdownEditor filePath={selectedFile} />)
    }

    return renderLazyView(<PreviewPanel />)
  }

  function renderSearchWorkspace() {
    return (
      <div className="flex h-full min-h-0 flex-col">
        {renderLazyView(<SearchTopBar />)}
        <div className="min-h-0 flex-1 overflow-hidden">
          {renderFileWorkspaceBody(
            "案件全文搜索",
            "从顶部输入关键词检索内容，点击左侧结果后在这里查看文件。",
          )}
        </div>
      </div>
    )
  }

  switch (activeView) {
    case "overview":
      return renderLazyView(<CaseOverview />)
    case "materials":
      return renderFileWorkspaceBody("材料预览区", "从左侧选择文件查看预览。")
    case "search":
      return renderSearchWorkspace()
    case "assistant":
      return renderLazyView(<ChatPanel />)
    case "commands":
      return renderLazyView(<SkillsPanel />)
    case "workflows":
      return renderLazyView(<WorkflowsView />)
    case "evidence":
      return (
        <WorkflowFrame>
          <WorkflowVipGuard workflowKey="evidence_book">
            {renderLazyView(<EvidenceBookPanel />)}
          </WorkflowVipGuard>
        </WorkflowFrame>
      )
    case "timeline":
      return (
        <WorkflowFrame>
          <WorkflowVipGuard workflowKey="timeline">
            {renderLazyView(<TimelinePanel />)}
          </WorkflowVipGuard>
        </WorkflowFrame>
      )
    case "ocr-cache":
      return renderLazyView(<OcrCachePanel />)
    case "notifications":
      return renderLazyView(<AnnouncementsView />)
    case "contract-review":
      return (
        <WorkflowFrame>
          <WorkflowVipGuard workflowKey="contract_review">
            {renderLazyView(<ContractReviewPanel />)}
          </WorkflowVipGuard>
        </WorkflowFrame>
      )
    case "document-desensitization":
      return (
        <WorkflowFrame>
          <WorkflowVipGuard workflowKey="document_desensitization">
            {renderLazyView(<DocumentDesensitizationPanel />)}
          </WorkflowVipGuard>
        </WorkflowFrame>
      )
    case "account":
      return renderLazyView(<AccountView />)
    case "settings":
      switch (settingsSection) {
        case "llm":
          return renderLazyView(<SettingsView />)
        case "permissions":
          return renderLazyView(<PermissionsPanel />)
        case "about":
          return renderLazyView(<SettingsAboutView />)
        default:
          return null
      }
    default:
      return null
  }
}
