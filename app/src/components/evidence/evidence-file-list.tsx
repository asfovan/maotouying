import { useEffect, useState } from "react"
import { Info, Link2, Loader2, RefreshCw, Unlink2 } from "lucide-react"
import { listDirectory } from "@/commands/fs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { joinPath, getFileName, normalizePath } from "@/lib/path-utils"
import { FileTypeIcon } from "@/components/ui/file-type-icon"
import { cn } from "@/lib/utils"
import { useEvidenceBookStore } from "@/stores/evidence-book-store"
import { showToast } from "@/stores/toast-store"
import type { FileNode } from "@/types/case"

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
  const [files, setFiles] = useState<FileNode[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [menu, setMenu] = useState<ContextMenuState | null>(null)
  const book = useEvidenceBookStore((state) => state.book)
  const bindingTargetEntry = useEvidenceBookStore((state) => state.bindingTargetEntry)
  const setBindingTargetEntry = useEvidenceBookStore((state) => state.setBindingTargetEntry)
  const bindEvidenceFileToTarget = useEvidenceBookStore((state) => state.bindEvidenceFileToTarget)
  const refreshOcrStatus = useEvidenceBookStore((state) => state.refreshOcrStatus)
  const unbindEvidenceFileFromTarget = useEvidenceBookStore((state) => state.unbindEvidenceFileFromTarget)

  const bindingTargetLive = bindingTargetEntry
    ? (book?.groups
        .find((group) => group.id === bindingTargetEntry.groupId)
        ?.tableEntries.find((entry) => entry.id === bindingTargetEntry.entryId) ?? null)
    : null
  const boundFileSet = new Set(
    bindingTargetLive?.filePaths.map((filePath) => normalizePath(`evidence/${getFileName(filePath)}`)) ?? [],
  )

  async function loadFiles() {
    setLoading(true)
    setLoadError(null)
    try {
      const [entries] = await Promise.all([
        listDirectory(joinPath(casePath, "evidence")),
        refreshOcrStatus(casePath),
      ])
      setFiles(
        entries
          .filter((entry) => !entry.is_dir && !entry.name.startsWith("."))
          .sort((a, b) => a.name.localeCompare(b.name, "zh-CN")),
      )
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
      showToast(error instanceof Error ? error.message : String(error), "error")
    }
  }

  async function handleUnbind(filePath: string) {
    try {
      await unbindEvidenceFileFromTarget(casePath, filePath)
      showToast("文件已从当前条目移除", "success")
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error")
    }
  }

  function openMenu(event: React.MouseEvent<HTMLDivElement>) {
    event.preventDefault()
    event.stopPropagation()
    setMenu({ x: event.clientX, y: event.clientY })
  }

  return (
    <div
      className={cn("relative flex h-full min-h-0 flex-col bg-muted/20", className)}
      onContextMenu={openMenu}
    >
      <div className="flex items-center justify-between border-b px-3 py-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
            <span>证据文件</span>
            <Tooltip>
              <TooltipTrigger
                render={<button type="button" className="rounded p-0.5 hover:bg-accent" aria-label="文件命名提示" />}
              >
                <Info className="h-3.5 w-3.5" />
              </TooltipTrigger>
              <TooltipContent side="bottom" align="start" className="max-w-64">
                导入前建议先整理文件名。相关联的材料请保持一致命名，例如“备案证明1”“备案证明2”。
              </TooltipContent>
            </Tooltip>
          </div>
          <div className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
            导入前先统一文件名，关联材料保持一致命名。
          </div>
          {bindingTargetLive ? (
            <div className="truncate text-[11px] text-muted-foreground">
              {bindingTargetLive.number || "未编号"} {bindingTargetLive.name || "未命名条目"}
            </div>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => void loadFiles()}
          disabled={loading}
          className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
          title="刷新"
        >
          <RefreshCw className={cn("h-3 w-3", loading && "animate-spin")} />
        </button>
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
            const fileReference = normalizePath(`evidence/${file.name}`)
            const isBoundToTarget = bindingTargetLive ? boundFileSet.has(fileReference) : false

            return (
              <div
                key={file.path}
                className={cn(
                  "flex items-center gap-2 px-3 py-1.5 text-xs transition-colors",
                  selectedFile === file.path
                    ? "bg-primary/10 text-primary"
                    : "text-foreground hover:bg-accent",
                  isBoundToTarget && "bg-emerald-50/70 text-emerald-700",
                )}
              >
                {bindingTargetLive ? (
                  isBoundToTarget ? (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        void handleUnbind(file.path)
                      }}
                      className="rounded p-0.5 text-destructive transition-colors hover:bg-destructive/10"
                      title="从当前条目移除此文件"
                    >
                      <Unlink2 className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        void handleBind(file.path)
                      }}
                      className="rounded p-0.5 text-emerald-600 transition-colors hover:bg-emerald-100 hover:text-emerald-700"
                      title="绑定到当前条目"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                    </button>
                  )
                ) : (
                  <span className="h-4 w-4 shrink-0" />
                )}

                <button
                  type="button"
                  onClick={() => onFileSelect(file.path)}
                  title={file.name}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <FileTypeIcon filePath={file.path} />
                  <span className="truncate">{file.name}</span>
                </button>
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
          <button
            type="button"
            onClick={() => {
              setMenu(null)
              void loadFiles()
            }}
            className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
          >
            <RefreshCw className="h-4 w-4" />
            刷新
          </button>
        </div>
      )}
    </div>
  )
}
