import { lazy, Suspense, useState } from "react"
import { FolderTree, RefreshCw, Upload } from "lucide-react"
import { listDirectory } from "@/commands/fs"
import { Button } from "@/components/ui/button"
import { useAppStore } from "@/stores/app-store"
import { showErrorToast } from "@/stores/toast-store"
import { FileTree } from "./file-tree"

const ImportMaterialsDialog = lazy(() =>
  import("@/components/case/import-materials-dialog").then((module) => ({
    default: module.ImportMaterialsDialog,
  })),
)

export function WorkspaceFilesPanel() {
  const currentCase = useAppStore((state) => state.currentCase)
  const setFileTree = useAppStore((state) => state.setFileTree)
  const [refreshing, setRefreshing] = useState(false)
  const [importDialogOpen, setImportDialogOpen] = useState(false)

  async function handleRefresh() {
    if (!currentCase) {
      return
    }

    setRefreshing(true)
    try {
      setFileTree(await listDirectory(currentCase.path))
    } catch (error) {
      showErrorToast(error, { operation: "刷新文件树" })
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <>
      {currentCase && importDialogOpen ? (
        <Suspense fallback={null}>
          <ImportMaterialsDialog
            open={importDialogOpen}
            onOpenChange={setImportDialogOpen}
            casePath={currentCase.path}
          />
        </Suspense>
      ) : null}

      <div className="flex h-full min-w-0 flex-col bg-file-tree">
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-[#E7E4DB] px-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <FolderTree className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate text-sm font-medium">案件文件</span>
          </div>
          <div className="flex items-center gap-0.5">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => void handleRefresh()}
              disabled={refreshing || !currentCase}
              title="刷新文件树"
            >
              <RefreshCw className={refreshing ? "animate-spin" : ""} />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setImportDialogOpen(true)}
              disabled={!currentCase}
              title="导入材料"
            >
              <Upload />
            </Button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden p-2">
          <FileTree onRefresh={handleRefresh} />
        </div>
      </div>
    </>
  )
}
