import { useState } from "react"
import { RefreshCw, Upload } from "lucide-react"
import { listDirectory } from "@/commands/fs"
import { useAppStore } from "@/stores/app-store"
import { Button } from "@/components/ui/button"
import { ImportMaterialsDialog } from "@/components/case/import-materials-dialog"
import { ContractReviewHistorySidebar } from "@/components/contract-review/contract-review-history-sidebar"
import { EvidenceFileList } from "@/components/evidence/evidence-file-list"
import { OcrCacheSidebar } from "@/components/ocr-cache/ocr-cache-sidebar"
import { showToast } from "@/stores/toast-store"
import { SkillsTreeNav } from "@/components/skills/skills-tree-nav"
import { SettingsNav } from "@/components/settings/settings-nav"
import { TimelineStatusSidebar } from "@/components/timeline/timeline-status-sidebar"
import { useEvidenceBookStore } from "@/stores/evidence-book-store"
import { useTimelineEventsStore } from "@/stores/timeline-events-store"
import { SearchPanel } from "@/components/search/search-panel"
import { FileTree } from "./file-tree"

export function SidebarPanel() {
  const activeView = useAppStore((s) => s.activeView)
  const currentCase = useAppStore((s) => s.currentCase)
  const setFileTree = useAppStore((s) => s.setFileTree)
  const previewFile = useEvidenceBookStore((s) => s.previewFile)
  const setPreviewFile = useEvidenceBookStore((s) => s.setPreviewFile)
  const timelinePreviewFile = useTimelineEventsStore((s) => s.previewFile)
  const setTimelinePreviewFile = useTimelineEventsStore((s) => s.setPreviewFile)
  const [importDialogOpen, setImportDialogOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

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

  if (activeView === "materials") {
    return (
      <>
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
        {currentCase && (
          <ImportMaterialsDialog
            open={importDialogOpen}
            onOpenChange={setImportDialogOpen}
            casePath={currentCase.path}
          />
        )}
      </>
    )
  }

  if (activeView === "commands") {
    return <SkillsTreeNav />
  }

  if (activeView === "evidence") {
    if (!currentCase) {
      return (
        <div className="flex h-full items-center justify-center px-4 text-center text-sm text-muted-foreground">
          未打开案件
        </div>
      )
    }

    return (
      <EvidenceFileList
        casePath={currentCase.path}
        selectedFile={previewFile}
        onFileSelect={setPreviewFile}
      />
    )
  }

  if (activeView === "search") {
    return <SearchPanel />
  }

  if (activeView === "settings") {
    return <SettingsNav />
  }

  if (activeView === "ocr-cache") {
    return <OcrCacheSidebar />
  }

  if (activeView === "timeline") {
    return (
      <TimelineStatusSidebar
        selectedFile={timelinePreviewFile}
        onFileSelect={setTimelinePreviewFile}
      />
    )
  }

  if (activeView === "contract-review") {
    return <ContractReviewHistorySidebar />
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
          <div className="mt-1 text-foreground">{currentCase?.caseNumber ?? "未填写"}</div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">案由</div>
          <div className="mt-1 text-foreground">{currentCase?.caseType ?? "未填写"}</div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">创建时间</div>
          <div className="mt-1 text-foreground">{currentCase?.createdAt ?? "未知"}</div>
        </div>
      </div>
    </div>
  )
}
