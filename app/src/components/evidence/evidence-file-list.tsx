import { Button } from "@/components/ui/button"
import { Suspense, lazy, useEffect, useState } from "react"
import { Link2, Loader2, RefreshCw, Unlink2, Upload } from "lucide-react"
import { listDirectory } from "@/commands/fs"
import { joinPath, normalizePath, relativePath } from "@/lib/path-utils"
import { FileTypeIcon } from "@/components/ui/file-type-icon"
import { cn } from "@/lib/utils"
import { useEvidenceBookStore } from "@/stores/evidence-book-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import type { FileNode } from "@/types/case"

interface EvidenceFileEntry {
  path: string
  name: string
  displayName: string
  reference: string
}

function flattenEvidenceTree(nodes: FileNode[]): FileNode[] {
  const output: FileNode[] = []
  for (const node of nodes) {
    if (node.name.startsWith(".")) {
      continue
    }
    if (node.is_dir) {
      if (node.children?.length) {
        output.push(...flattenEvidenceTree(node.children))
      }
    } else {
      output.push(node)
    }
  }
  return output
}

const ImportMaterialsDialog = lazy(() =>
  import("@/components/case/import-materials-dialog").then((module) => ({
    default: module.ImportMaterialsDialog,
  })),
)

interface ContextMenuState {
  x: number
  y: number
}

interface EvidenceFileListProps {
  casePath: string
  selectedFile: string | null
  onFileSelect: (path: string) => void
  className?: string
}

export function EvidenceFileList({
  casePath,
  selectedFile,
  onFileSelect,
  className,
}: EvidenceFileListProps) {
  const [files, setFiles] = useState<EvidenceFileEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [menu, setMenu] = useState<ContextMenuState | null>(null)
  const [importDialogOpen, setImportDialogOpen] = useState(false)
  const book = useEvidenceBookStore((state) => state.book)
  const bindingTargetEntry = useEvidenceBookStore((state) => state.bindingTargetEntry)
  const setBindingTargetEntry = useEvidenceBookStore((state) => state.setBindingTargetEntry)
  const bindEvidenceFileToTarget = useEvidenceBookStore((state) => state.bindEvidenceFileToTarget)
  const checkFileSync = useEvidenceBookStore((state) => state.checkFileSync)
  const refreshOcrStatus = useEvidenceBookStore((state) => state.refreshOcrStatus)
  const unbindEvidenceFileFromTarget = useEvidenceBookStore((state) => state.unbindEvidenceFileFromTarget)

  const bindingTargetLive = bindingTargetEntry
    ? (book?.groups
        .find((group) => group.id === bindingTargetEntry.groupId)
        ?.tableEntries.find((entry) => entry.id === bindingTargetEntry.entryId) ?? null)
    : null
  const boundFileSet = new Set(
    bindingTargetLive?.filePaths.map((filePath) => normalizePath(filePath).replace(/^\/+/, "")) ?? [],
  )

  async function loadFiles() {
    setLoading(true)
    setLoadError(null)
    try {
      const [entries] = await Promise.all([
        listDirectory(joinPath(casePath, "evidence")),
        refreshOcrStatus(casePath),
        checkFileSync(casePath),
      ])
      const flat = flattenEvidenceTree(entries)
      const mapped: EvidenceFileEntry[] = []
      for (const node of flat) {
        const rel = relativePath(casePath, node.path)
        if (!rel) {
          continue
        }
        const reference = normalizePath(rel).replace(/^\/+/, "")
        const displayName = reference.startsWith("evidence/") ? reference.slice("evidence/".length) : node.name
        mapped.push({
          path: node.path,
          name: node.name,
          displayName,
          reference,
        })
      }
      mapped.sort((a, b) => a.displayName.localeCompare(b.displayName, "zh-CN"))
      setFiles(mapped)
    } catch {
      setFiles([])
      setLoadError("无法读取目录")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadFiles()
  }, [casePath])

  useEffect(() => {
    if (bindingTargetEntry && !bindingTargetLive) {
      setBindingTargetEntry(null)
    }
  }, [bindingTargetEntry, bindingTargetLive, setBindingTargetEntry])

  useEffect(() => {
    if (!menu) {
      return
    }

    const closeMenu = () => setMenu(null)
    window.addEventListener("click", closeMenu)
    window.addEventListener("blur", closeMenu)

    return () => {
      window.removeEventListener("click", closeMenu)
      window.removeEventListener("blur", closeMenu)
    }
  }, [menu])

  async function handleBind(filePath: string) {
    try {
      await bindEvidenceFileToTarget(casePath, filePath)
      showToast("文件已绑定到当前条目", "success")
    } catch (error) {
      showErrorToast(error)
    }
  }

  async function handleUnbind(filePath: string) {
    try {
      await unbindEvidenceFileFromTarget(casePath, filePath)
      showToast("文件已从当前条目移除", "success")
    } catch (error) {
      showErrorToast(error)
    }
  }

  function openMenu(event: React.MouseEvent<HTMLDivElement>) {
    event.preventDefault()
    event.stopPropagation()
    setMenu({ x: event.clientX, y: event.clientY })
  }

  return (
    <div
      className={cn("relative flex h-full min-h-0 flex-col bg-file-tree", className)}
      onContextMenu={openMenu}
    >
      <div className="flex items-center justify-between border-b px-3 py-2">
        <div className="min-w-0">
          <div className="text-xs font-medium text-muted-foreground">证据文件</div>
          {bindingTargetLive ? (
            <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
              {bindingTargetLive.number || "未编号"} {bindingTargetLive.name || "未命名条目"}
            </div>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          <Button unstyled
            variant="ghost"
            type="button"
            onClick={() => void loadFiles()}
            disabled={loading}
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
            tooltip="刷新文件列表"
            aria-label="刷新文件列表"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          </Button>
          <Button unstyled
            variant="ghost"
            type="button"
            onClick={() => setImportDialogOpen(true)}
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            tooltip="导入文件到 evidence/"
            aria-label="导入文件到 evidence/"
          >
            <Upload className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {loading && files.length === 0 ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          </div>
        ) : loadError ? (
          <p className="px-3 py-4 text-center text-xs text-muted-foreground">{loadError}</p>
        ) : files.length === 0 ? (
          <p className="px-3 py-4 text-center text-xs text-muted-foreground">暂无文件</p>
        ) : (
          files.map((file) => {
            const isBoundToTarget = bindingTargetLive ? boundFileSet.has(file.reference) : false

            return (
              <div
                key={file.path}
                className={cn(
                  "flex items-center gap-2 rounded-md px-3 py-1.5 text-xs transition-[background-color,color,transform,box-shadow]",
                  selectedFile === file.path
                    ? "-translate-y-px bg-selected-surface font-medium text-foreground shadow-[0_1px_2px_rgb(37_38_34_/_10%)]"
                    : "text-foreground hover:bg-surface-hover",
                  isBoundToTarget && "text-emerald-700",
                )}
              >
                {bindingTargetLive ? (
                  isBoundToTarget ? (
                    <Button unstyled
                      variant="ghost"
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        void handleUnbind(file.path)
                      }}
                      className="rounded p-0.5 text-destructive transition-colors hover:bg-destructive/10"
                      tooltip="从当前条目移除此文件"
                    >
                      <Unlink2 className="h-3.5 w-3.5" />
                    </Button>
                  ) : (
                    <Button unstyled
                      variant="ghost"
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        void handleBind(file.path)
                      }}
                      className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
                      tooltip="绑定到当前条目"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                    </Button>
                  )
                ) : (
                  <span className="h-4 w-4 shrink-0" />
                )}

                <Button unstyled
                  variant="ghost"
                  type="button"
                  onClick={() => onFileSelect(file.path)}
                  tooltip={file.displayName}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <FileTypeIcon filePath={file.path} />
                  <span className="truncate">{file.displayName}</span>
                </Button>
              </div>
            )
          })
        )}
      </div>

      {menu && (
        <div
          className="fixed z-[90] min-w-32 rounded-lg border bg-popover p-1 shadow-lg"
          style={{ top: menu.y, left: menu.x }}
        >
          <Button unstyled
            variant="ghost"
            type="button"
            onClick={() => {
              setMenu(null)
              void loadFiles()
            }}
            className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
          >
            <RefreshCw className="h-4 w-4" />
            刷新
          </Button>
        </div>
      )}

      {importDialogOpen ? (
        <Suspense fallback={null}>
          <ImportMaterialsDialog
            open={importDialogOpen}
            onOpenChange={(open) => {
              setImportDialogOpen(open)
              if (!open) {
                void loadFiles()
              }
            }}
            casePath={casePath}
            initialTarget="evidence"
            lockTarget
          />
        </Suspense>
      ) : null}
    </div>
  )
}
