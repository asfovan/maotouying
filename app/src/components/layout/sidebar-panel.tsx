import { lazy, Suspense, useEffect, useState, type ReactNode } from "react"
import { RefreshCw, Upload } from "lucide-react"
import { listDirectory, updateCaseMetadata } from "@/commands/fs"
import { useAppStore } from "@/stores/app-store"
import { Button } from "@/components/ui/button"
import { showToast } from "@/stores/toast-store"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useEvidenceBookStore } from "@/stores/evidence-book-store"
import { useTimelineEventsStore } from "@/stores/timeline-events-store"
import { formatCaseCreatedAtBeijing } from "@/lib/case-display"
import { AccountFooter } from "./account-footer"
import { FileTree } from "./file-tree"

const ImportMaterialsDialog = lazy(() =>
  import("@/components/case/import-materials-dialog").then((module) => ({
    default: module.ImportMaterialsDialog,
  })),
)
const ContractReviewHistorySidebar = lazy(() =>
  import("@/components/contract-review/contract-review-history-sidebar").then((module) => ({
    default: module.ContractReviewHistorySidebar,
  })),
)
const DocumentDesensitizationHistorySidebar = lazy(() =>
  import("@/components/document-desensitization/document-desensitization-history-sidebar").then((module) => ({
    default: module.DocumentDesensitizationHistorySidebar,
  })),
)
const EvidenceFileList = lazy(() =>
  import("@/components/evidence/evidence-file-list").then((module) => ({
    default: module.EvidenceFileList,
  })),
)
const OcrCacheSidebar = lazy(() =>
  import("@/components/ocr-cache/ocr-cache-sidebar").then((module) => ({
    default: module.OcrCacheSidebar,
  })),
)
const SkillsTreeNav = lazy(() =>
  import("@/components/skills/skills-tree-nav").then((module) => ({
    default: module.SkillsTreeNav,
  })),
)
const SettingsNav = lazy(() =>
  import("@/components/settings/settings-nav").then((module) => ({
    default: module.SettingsNav,
  })),
)
const AccountNav = lazy(() =>
  import("@/components/account/account-nav").then((module) => ({
    default: module.AccountNav,
  })),
)
const TimelineStatusSidebar = lazy(() =>
  import("@/components/timeline/timeline-status-sidebar").then((module) => ({
    default: module.TimelineStatusSidebar,
  })),
)
const SearchPanel = lazy(() =>
  import("@/components/search/search-panel").then((module) => ({
    default: module.SearchPanel,
  })),
)
const WorkflowsNav = lazy(() =>
  import("@/components/workflows/workflows-nav").then((module) => ({
    default: module.WorkflowsNav,
  })),
)
const CustomerServiceContactNav = lazy(() =>
  import("@/components/announcements/customer-service-contact-nav").then((module) => ({
    default: module.CustomerServiceContactNav,
  })),
)

export function SidebarPanel() {
  const activeView = useAppStore((s) => s.activeView)
  const currentCase = useAppStore((s) => s.currentCase)
  const setCurrentCase = useAppStore((s) => s.setCurrentCase)
  const setFileTree = useAppStore((s) => s.setFileTree)
  const previewFile = useEvidenceBookStore((s) => s.previewFile)
  const setPreviewFile = useEvidenceBookStore((s) => s.setPreviewFile)
  const timelinePreviewFile = useTimelineEventsStore((s) => s.previewFile)
  const setTimelinePreviewFile = useTimelineEventsStore((s) => s.setPreviewFile)
  const [importDialogOpen, setImportDialogOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const [editForm, setEditForm] = useState({ caseNumber: "", caseType: "" })
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!currentCase || !editDialogOpen) {
      return
    }

    setEditForm({
      caseNumber: currentCase.caseNumber ?? "",
      caseType: currentCase.caseType ?? "",
    })
  }, [currentCase, editDialogOpen])

  async function handleRefresh() {
    if (!currentCase) {
      return
    }

    setRefreshing(true)
    try {
      const tree = await listDirectory(currentCase.path)
      setFileTree(tree)
    } catch (error) {
      showToast(`刷新文件树失败：${String(error)}`, "error")
    } finally {
      setRefreshing(false)
    }
  }

  async function handleSaveCaseMetadata() {
    if (!currentCase) {
      return
    }

    setSaving(true)

    try {
      const updatedCase = await updateCaseMetadata(currentCase.path, {
        caseNumber: editForm.caseNumber,
        caseType: editForm.caseType,
      })
      setCurrentCase(updatedCase)
      setEditDialogOpen(false)
      showToast("案件信息已更新", "success")
    } catch (error) {
      showToast(`保存案件信息失败：${error instanceof Error ? error.message : String(error)}`, "error")
    } finally {
      setSaving(false)
    }
  }

  function renderLoadingState() {
    return (
      <div className="flex h-full items-center justify-center px-4 text-center text-sm text-muted-foreground">
        加载中...
      </div>
    )
  }

  function renderLazySidebar(content: ReactNode) {
    return <Suspense fallback={renderLoadingState()}>{content}</Suspense>
  }

  function renderContent(): ReactNode {
    if (activeView === "materials") {
      return (
        <div className="flex h-full flex-col">
          <div className="flex items-center justify-between border-b px-3 py-2">
            <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              案件材料
            </div>
            <div className="flex items-center gap-1">
              {currentCase && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={handleRefresh}
                  disabled={refreshing}
                  title="刷新文件树"
                >
                  <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
                </Button>
              )}
              {currentCase && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setImportDialogOpen(true)}
                  title="导入材料"
                >
                  <Upload className="h-4 w-4" />
                </Button>
              )}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden">
            <FileTree onRefresh={handleRefresh} />
          </div>
        </div>
      )
    }

    if (activeView === "commands") {
      return renderLazySidebar(<SkillsTreeNav />)
    }

    if (activeView === "evidence") {
      if (!currentCase) {
        return (
          <div className="flex h-full items-center justify-center px-4 text-center text-sm text-muted-foreground">
            未打开案件
          </div>
        )
      }

      return renderLazySidebar(
        <EvidenceFileList
          casePath={currentCase.path}
          selectedFile={previewFile}
          onFileSelect={setPreviewFile}
        />,
      )
    }

    if (activeView === "search") {
      return renderLazySidebar(<SearchPanel />)
    }

    if (activeView === "settings") {
      return renderLazySidebar(<SettingsNav />)
    }

    if (activeView === "account") {
      return renderLazySidebar(<AccountNav />)
    }

    if (activeView === "ocr-cache") {
      return renderLazySidebar(<OcrCacheSidebar />)
    }

    if (activeView === "timeline") {
      return renderLazySidebar(
        <TimelineStatusSidebar
          selectedFile={timelinePreviewFile}
          onFileSelect={setTimelinePreviewFile}
        />,
      )
    }

    if (activeView === "contract-review") {
      return renderLazySidebar(<ContractReviewHistorySidebar />)
    }

    if (activeView === "document-desensitization") {
      return renderLazySidebar(<DocumentDesensitizationHistorySidebar />)
    }

    if (activeView === "workflows") {
      return renderLazySidebar(<WorkflowsNav />)
    }

    if (activeView === "notifications") {
      return renderLazySidebar(<CustomerServiceContactNav />)
    }

    return (
      <div className="flex h-full flex-col">
        <div className="border-b px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          案件信息
        </div>
        <div className="space-y-3 p-4 text-sm">
          <div>
            <div className="text-xs text-muted-foreground">案件名称</div>
            <div className="mt-1 font-medium text-foreground">
              {currentCase?.name ?? "未打开案件"}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">案号</div>
            <button
              type="button"
              onClick={() => setEditDialogOpen(true)}
              className="mt-1 block rounded-md px-1 py-0.5 text-left text-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
            >
              {currentCase?.caseNumber ?? "未填写，点击修改"}
            </button>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">案由</div>
            <button
              type="button"
              onClick={() => setEditDialogOpen(true)}
              className="mt-1 block rounded-md px-1 py-0.5 text-left text-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
            >
              {currentCase?.caseType ?? "未填写，点击修改"}
            </button>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">创建时间</div>
            <div className="mt-1 text-foreground">
              {currentCase ? formatCaseCreatedAtBeijing(currentCase.createdAt) : "未知"}
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <>
      <Dialog
        open={editDialogOpen}
        onOpenChange={(nextOpen) => {
          if (!saving) {
            setEditDialogOpen(nextOpen)
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>修改案件信息</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="sidebar-case-number">案号</Label>
              <Input
                id="sidebar-case-number"
                value={editForm.caseNumber}
                onChange={(event) =>
                  setEditForm((prev) => ({ ...prev, caseNumber: event.target.value }))
                }
                placeholder="请输入案号"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="sidebar-case-type">案由</Label>
              <Input
                id="sidebar-case-type"
                value={editForm.caseType}
                onChange={(event) =>
                  setEditForm((prev) => ({ ...prev, caseType: event.target.value }))
                }
                placeholder="请输入案由"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditDialogOpen(false)} disabled={saving}>
              取消
            </Button>
            <Button onClick={() => void handleSaveCaseMetadata()} disabled={saving}>
              {saving ? "保存中..." : "保存"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {currentCase && importDialogOpen ? (
        <Suspense fallback={null}>
          <ImportMaterialsDialog
            open={importDialogOpen}
            onOpenChange={setImportDialogOpen}
            casePath={currentCase.path}
          />
        </Suspense>
      ) : null}

      <div className="flex h-full flex-col">
        <div className="min-h-0 flex-1 overflow-hidden">{renderContent()}</div>
        <AccountFooter />
      </div>
    </>
  )
}
