import { useEffect, useState } from "react"
import { open } from "@tauri-apps/plugin-dialog"
import { FilePlus2, Loader2, RefreshCw, Trash2 } from "lucide-react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { FileTypeIcon } from "@/components/ui/file-type-icon"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import {
  useTimelineFilesStore,
  type TimelineFileListEntry,
} from "@/stores/timeline-files-store"
import { useTimelineGenerationStore } from "@/stores/timeline-generation-store"

interface TimelineFileListProps {
  casePath: string
  selectedFile: string | null
  onFileSelect: (path: string) => void
}

export function TimelineFileList({
  casePath,
  selectedFile,
  onFileSelect,
}: TimelineFileListProps) {
  const dataVersion = useAppStore((state) => state.dataVersion)
  const files = useTimelineFilesStore((state) => state.files)
  const loading = useTimelineFilesStore((state) => state.loading)
  const importing = useTimelineFilesStore((state) => state.importing)
  const deletingPath = useTimelineFilesStore((state) => state.deletingPath)
  const error = useTimelineFilesStore((state) => state.error)
  const initializeForCase = useTimelineFilesStore((state) => state.initializeForCase)
  const refresh = useTimelineFilesStore((state) => state.refresh)
  const importFiles = useTimelineFilesStore((state) => state.importFiles)
  const deleteFile = useTimelineFilesStore((state) => state.deleteFile)
  const generationRunning = useTimelineGenerationStore((state) => state.abortController !== null)
  const progressStatus = useTimelineGenerationStore((state) => state.progress?.status)
  const [deleteTarget, setDeleteTarget] = useState<TimelineFileListEntry | null>(null)

  useEffect(() => {
    void initializeForCase(casePath)
    return () => {
      void initializeForCase(null)
    }
  }, [casePath, initializeForCase])

  useEffect(() => {
    if (useTimelineFilesStore.getState().casePath === casePath) {
      void refresh()
    }
  }, [casePath, dataVersion, progressStatus, refresh])

  async function handleImport() {
    const selected = await open({
      directory: false,
      multiple: true,
      title: "添加时间线文件",
      filters: [{
        name: "时间线支持文件",
        extensions: ["pdf", "docx", "xlsx", "txt", "md", "jpg", "jpeg", "png"],
      }],
    })
    if (!selected) return
    await importFiles(Array.isArray(selected) ? selected : [selected])
  }

  const extractedCount = files.filter((file) => file.status === "extracted").length

  return (
    <TooltipProvider delay={180}>
      <div className="flex h-full min-h-0 flex-col bg-left-sidebar text-[var(--skill-foreground)]">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-[#E7E4DB] px-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium">时间线文件</p>
            <p className="mt-0.5 text-[10px] tabular-nums text-[var(--skill-muted-foreground)]">
              已提取 {extractedCount}/{files.length}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            tooltip={importing
              ? "正在添加时间线文件"
              : generationRunning
                ? "时间线生成中，暂不能添加文件"
                : "添加时间线文件"}
            tooltipSide="bottom"
            onClick={() => void handleImport()}
            disabled={importing || generationRunning}
          >
            {importing ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <FilePlus2 className="size-4" aria-hidden="true" />
            )}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            tooltip={loading ? "正在刷新时间线文件" : "刷新时间线文件"}
            tooltipSide="bottom"
            onClick={() => void refresh()}
            disabled={loading}
          >
            <RefreshCw className={cn("size-4", loading && "animate-spin")} aria-hidden="true" />
          </Button>
        </div>

        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-1 p-2">
            {loading && files.length === 0 ? (
              <div className="flex min-h-32 items-center justify-center gap-2 text-xs text-[var(--skill-muted-foreground)]">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                正在读取文件...
              </div>
            ) : error ? (
              <div className="rounded-xl bg-[#F2EEE6] px-3 py-4 text-xs leading-5 text-destructive">
                {error}
              </div>
            ) : files.length === 0 ? (
              <div className="rounded-xl bg-[#F2EEE6] px-3 py-5 text-center text-xs leading-5 text-[var(--skill-muted-foreground)]">
                暂无时间线文件
                <br />
                点击上方按钮添加材料，或在案件文件中右键选择“提取时间线”自动导入
              </div>
            ) : files.map((file) => (
              <div
                key={file.relativePath}
                className={cn(
                  "group flex min-w-0 items-center rounded-xl transition-colors hover:bg-[#E7E4DB]",
                  selectedFile === file.absolutePath && "bg-[var(--skill-accent-soft)]",
                )}
              >
                <Button
                  unstyled
                  type="button"
                  className="flex h-11 min-w-0 flex-1 items-center gap-2 px-2 text-left"
                  onClick={() => onFileSelect(file.absolutePath)}
                >
                  <FileTypeIcon filePath={file.absolutePath} />
                  <div className="min-w-0 flex-1">
                    <TruncatedTextTooltip
                      text={file.name}
                      className="block truncate text-xs font-medium"
                      tooltipClassName="max-w-md"
                      side="right"
                      align="start"
                    />
                    {file.processedAt ? (
                      <p className="mt-0.5 truncate text-[10px] text-[var(--skill-muted-foreground)]">
                        {file.processedAt.replace("T", " ").slice(0, 16)}
                      </p>
                    ) : null}
                  </div>
                </Button>

                {file.status === "extracted" ? (
                  <Tooltip>
                    <TooltipTrigger
                      render={(
                        <span className="shrink-0">
                          <Badge
                            size="xs"
                            className="whitespace-nowrap bg-[#E8EFEA] text-[#5F625D]"
                          >
                            已提取
                          </Badge>
                        </span>
                      )}
                    />
                    <TooltipContent side="right" className="max-w-72 text-xs leading-5">
                      {file.statusReason}
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  <Badge
                    size="xs"
                    className="shrink-0 whitespace-nowrap bg-[#E7E4DB] text-[#5F625D]"
                  >
                    未提取
                  </Badge>
                )}

                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="mx-1 shrink-0 cursor-pointer text-[var(--skill-muted-foreground)] opacity-0 hover:text-destructive disabled:cursor-not-allowed group-hover:opacity-100 group-focus-within:opacity-100"
                  tooltip="删除时间线文件"
                  onClick={() => setDeleteTarget(file)}
                  disabled={generationRunning || deletingPath === file.absolutePath}
                >
                  {deletingPath === file.absolutePath ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  )}
                </Button>
              </div>
            ))}
          </div>
        </ScrollArea>
      </div>

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deletingPath) setDeleteTarget(null)
        }}
      >
        <AlertDialogContent size="sm" className="skills-reference-surface bg-[#FAF9F5]">
          <AlertDialogHeader>
            <AlertDialogTitle>删除这个时间线文件？</AlertDialogTitle>
            <AlertDialogDescription className="text-xs leading-5">
              只会删除 timeline/ 中的副本。非 VIP 状态下，已有时间线中的来源引用不会被改写。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="bg-[#F2EEE6]">
            <AlertDialogCancel disabled={Boolean(deletingPath)}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={!deleteTarget || Boolean(deletingPath)}
              onClick={() => {
                if (!deleteTarget) return
                void deleteFile(deleteTarget.absolutePath).then((deleted) => {
                  if (deleted) setDeleteTarget(null)
                })
              }}
            >
              {deletingPath ? "删除中..." : "确认删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </TooltipProvider>
  )
}
