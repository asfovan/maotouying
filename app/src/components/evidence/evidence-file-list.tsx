import { Button } from "@/components/ui/button"
import { Suspense, lazy, useEffect, useState } from "react"
import { Link2, Loader2, RefreshCw, Unlink2, Upload } from "lucide-react"
import { listDirectory } from "@/commands/fs"
import { joinPath, normalizePath, relativePath } from "@/lib/path-utils"
import { useWorkflowActionDecision } from "@/lib/workflow-authorization"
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
  const mutateDecision = useWorkflowActionDecision("evidence_book", "mutate")
  const canMutate = mutateDecision.allowed
  const mutationDisabledReason = canMutate
    ? undefined
    : `${mutateDecision.message} ${mutateDecision.hint}`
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
    if (!canMutate && bindingTargetEntry) {
      setBindingTargetEntry(null)
    }
  }, [bindingTargetEntry, canMutate, setBindingTargetEntry])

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
    if (!canMutate) return
    try {
      await bindEvidenceFileToTarget(casePath, filePath)
      showToast("文件已绑定到当前条目", "success")
    } catch (error) {
      showErrorToast(error)
    }
  }

  async function handleUnbind(filePath: string) {
    if (!canMutate) return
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
      className={cn(
        "skills-reference-surface relative flex h-full min-h-0 flex-col bg-[var(--skill-canvas)] text-[var(--skill-foreground)]",
        className,
      )}
      onContextMenu={openMenu}
    >
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--skill-border)] px-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold">证据文件</div>
          {bindingTargetLive ? (
            <div className="mt-0.5 truncate text-[10px] text-[var(--skill-muted-foreground)]">
              {bindingTargetLive.number || "未编号"} {bindingTargetLive.name || "未命名条目"}
            </div>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-xs"
            type="button"
            onClick={() => void loadFiles()}
            disabled={loading}
            className="rounded-full text-[var(--skill-muted-foreground)]"
            tooltip="刷新文件列表"
            aria-label="刷新文件列表"
          >
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            type="button"
            onClick={() => setImportDialogOpen(true)}
            className="rounded-full text-[var(--skill-muted-foreground)]"
            tooltip="导入文件到 evidence/"
            aria-label="导入文件到 evidence/"
          >
            <Upload className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
        {loading && files.length === 0 ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="size-4 animate-spin text-[var(--skill-muted-foreground)]" aria-hidden="true" />
          </div>
        ) : loadError ? (
          <p className="rounded-[16px] border border-dashed border-[var(--skill-border-strong)] bg-[#F2EEE6] px-3 py-5 text-center text-xs text-[var(--skill-muted-foreground)] dark:bg-[var(--skill-card)]">{loadError}</p>
        ) : files.length === 0 ? (
          <div className="rounded-[16px] border border-dashed border-[var(--skill-border-strong)] bg-[#F2EEE6] px-3 py-5 text-center dark:bg-[var(--skill-card)]">
            <p className="text-xs font-medium">暂无证据文件</p>
            <p className="mt-1 text-[10px] leading-4 text-[var(--skill-muted-foreground)]">点击右上角导入材料到 evidence/</p>
          </div>
        ) : (
          <div className="space-y-1.5">
            {files.map((file) => {
            const isBoundToTarget = bindingTargetLive ? boundFileSet.has(file.reference) : false

            return (
              <div
                key={file.path}
                className={cn(
                  "flex min-w-0 items-center gap-2 rounded-[14px] border border-transparent px-2.5 py-2 text-xs transition-[border-color,background-color,box-shadow]",
                  selectedFile === file.path
                    ? "border-[var(--skill-accent)]/25 bg-[var(--skill-accent-soft)] font-medium shadow-[0_1px_2px_rgb(31_38_33_/_4%)]"
                    : "bg-[#F2EEE6] hover:bg-[#E7E4DB] dark:bg-[var(--skill-card)] dark:hover:bg-[var(--skill-muted)]",
                  isBoundToTarget && "text-emerald-700 dark:text-emerald-300",
                )}
              >
                {bindingTargetLive ? (
                  isBoundToTarget ? (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        void handleUnbind(file.path)
                      }}
                      disabled={!canMutate}
                      className="rounded-full text-destructive hover:bg-destructive/10"
                      tooltip={!canMutate ? mutationDisabledReason : "从当前条目移除此文件"}
                      aria-label="从当前条目移除此文件"
                    >
                      <Unlink2 className="size-3.5" aria-hidden="true" />
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        void handleBind(file.path)
                      }}
                      disabled={!canMutate}
                      className="rounded-full text-[var(--skill-muted-foreground)]"
                      tooltip={!canMutate ? mutationDisabledReason : "绑定到当前条目"}
                      aria-label="绑定到当前条目"
                    >
                      <Link2 className="size-3.5" aria-hidden="true" />
                    </Button>
                  )
                ) : (
                  <span className="h-4 w-4 shrink-0" />
                )}

                <Button
                  unstyled
                  type="button"
                  onClick={() => onFileSelect(file.path)}
                  tooltip={file.displayName}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left"
                >
                  <FileTypeIcon filePath={file.path} />
                  <span className="truncate">{file.displayName}</span>
                </Button>
              </div>
            )
            })}
          </div>
        )}
      </div>

      {menu && (
        <div
          className="fixed z-[90] min-w-32 rounded-xl border border-[var(--skill-border)] bg-[var(--skill-card)] p-1 shadow-lg"
          style={{ top: menu.y, left: menu.x }}
        >
          <Button
            unstyled
            type="button"
            onClick={() => {
              setMenu(null)
              void loadFiles()
            }}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs hover:bg-[var(--skill-muted)]"
          >
            <RefreshCw className="size-4" aria-hidden="true" />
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
