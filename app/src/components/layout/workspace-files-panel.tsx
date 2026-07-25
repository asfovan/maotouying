import { lazy, Suspense, useState } from "react"
import { RefreshCw, Upload } from "lucide-react"
import { listDirectory } from "@/commands/fs"
import { Button } from "@/components/ui/button"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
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
  const bumpDataVersion = useAppStore((state) => state.bumpDataVersion)
  const [refreshing, setRefreshing] = useState(false)
  const [importDialogOpen, setImportDialogOpen] = useState(false)

  async function handleRefresh() {
    if (!currentCase) {
      return
    }

    setRefreshing(true)
    try {
      setFileTree(await listDirectory(currentCase.path))
      bumpDataVersion()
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
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#E7E4DB] px-3">
          <div className="mr-2 min-w-0 flex-1 space-y-0.5">
            <div className="truncate text-xs font-medium text-muted-foreground">案件文件</div>
            <TruncatedTextTooltip
              text={currentCase?.name ?? "未打开案件"}
              className="text-xs text-muted-foreground"
              side="left"
            />
          </div>
          <TooltipProvider delay={300}>
            <div className="flex items-center gap-0.5">
              <Tooltip>
                <TooltipTrigger render={<span className="inline-flex" />}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => void handleRefresh()}
                    disabled={refreshing || !currentCase}
                    aria-label="刷新文件树"
                  >
                    <RefreshCw
                      className={`size-3.5 text-muted-foreground ${refreshing ? "animate-spin" : ""}`}
                    />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">刷新文件树</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger render={<span className="inline-flex" />}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setImportDialogOpen(true)}
                    disabled={!currentCase}
                    aria-label="导入材料"
                  >
                    <Upload className="size-3.5 text-muted-foreground" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">导入材料</TooltipContent>
              </Tooltip>
            </div>
          </TooltipProvider>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden p-2">
          <FileTree onRefresh={handleRefresh} />
        </div>
      </div>
    </>
  )
}
