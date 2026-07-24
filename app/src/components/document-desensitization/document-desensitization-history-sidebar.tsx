import { useEffect, useState } from "react"
import { FileClock, Trash2 } from "lucide-react"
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
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import {
  deleteDocumentDesensitizationRecord,
  readDocumentDesensitizationHistory,
  type DocumentDesensitizationHistoryRecord,
} from "@/lib/document-desensitization-history"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import {
  isDocumentDesensitizingPhase,
  useDocumentDesensitizationStore,
} from "@/stores/document-desensitization-store"
import { showToast } from "@/stores/toast-store"

function formatDesensitizedAt(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return value.replace("T", " ").slice(0, 16)
  }

  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
}

export function DocumentDesensitizationHistorySidebar() {
  const currentCase = useAppStore((state) => state.currentCase)
  const setDocumentDesensitizationFile = useAppStore(
    (state) => state.setDocumentDesensitizationFile,
  )
  const documentDesensitizationFile = useAppStore((state) => state.documentDesensitizationFile)
  const phase = useDocumentDesensitizationStore((state) => state.phase)
  const activeOutputPath = useDocumentDesensitizationStore((state) => state.result?.outputPath)
  const loadFromHistory = useDocumentDesensitizationStore((state) => state.loadFromHistory)

  const [records, setRecords] = useState<DocumentDesensitizationHistoryRecord[]>([])
  const [pendingDelete, setPendingDelete] = useState<DocumentDesensitizationHistoryRecord | null>(null)
  const [deleting, setDeleting] = useState(false)
  const isRunning = isDocumentDesensitizingPhase(phase)

  async function load() {
    if (!currentCase) {
      setRecords([])
      return
    }

    const index = await readDocumentDesensitizationHistory(currentCase.path)
    setRecords([...index.records].reverse())
  }

  useEffect(() => {
    void load()
  }, [currentCase?.path])

  useEffect(() => {
    if (phase === "done") {
      void load()
    }
  }, [phase])

  async function handleDelete() {
    if (!currentCase || !pendingDelete || isRunning) {
      return
    }

    setDeleting(true)
    try {
      await deleteDocumentDesensitizationRecord(currentCase.path, pendingDelete.id)
      setPendingDelete(null)
      await load()
    } catch (error) {
      showToast(`删除脱敏记录失败：${error instanceof Error ? error.message : String(error)}`, "error")
    } finally {
      setDeleting(false)
    }
  }

  function handleSelect(record: DocumentDesensitizationHistoryRecord) {
    if (isRunning) {
      showToast("文档脱敏进行中，请待完成后再查看历史记录", "warning")
      return
    }

    loadFromHistory(record)
    setDocumentDesensitizationFile(record.sourceFilePath)
  }

  if (!currentCase) {
    return (
      <div className="skills-reference-surface flex h-full items-center justify-center bg-[var(--skill-canvas)] px-4 text-center text-sm text-[var(--skill-muted-foreground)]">
        未打开案件
      </div>
    )
  }

  return (
    <div className="skills-reference-surface h-full min-h-0 overflow-y-auto bg-[var(--skill-canvas)] text-[var(--skill-foreground)]">
      <div className="mx-auto w-full max-w-[1180px] px-4 py-4 sm:px-6 lg:px-8">
        {isRunning ? (
          <div className="mb-3 flex items-center justify-between gap-3 rounded-[16px] border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-300">
            <span>文档脱敏正在后台执行，任务完成后可打开或删除历史记录。</span>
            <Badge variant="warning" size="xs" className="shrink-0">任务中</Badge>
          </div>
        ) : null}

        {records.length === 0 ? (
          <div className="flex min-h-64 items-center justify-center">
            <div className="max-w-sm rounded-[18px] border border-dashed border-[var(--skill-border-strong)] bg-[#F2EEE6] px-6 py-8 text-center dark:bg-[var(--skill-card)]">
              <FileClock className="mx-auto size-5 text-[var(--skill-muted-foreground)]" aria-hidden="true" />
              <p className="mt-2 text-xs font-medium">暂无脱敏记录</p>
              <p className="mt-1 text-[11px] leading-5 text-[var(--skill-muted-foreground)]">
                在材料面板右键 PDF、DOCX 或文本文件，选择“文档脱敏”。
              </p>
            </div>
          </div>
        ) : (
          <div className={cn("grid gap-2 md:grid-cols-2 xl:grid-cols-3", isRunning && "opacity-60")}>
            {records.map((record) => {
              const isSelected = activeOutputPath
                ? activeOutputPath === record.outputFilePath
                : documentDesensitizationFile === record.sourceFilePath

              return (
                <article key={record.id} className="group relative min-w-0">
                  <Button
                    unstyled
                    type="button"
                    onClick={() => handleSelect(record)}
                    disabled={isRunning}
                    className={cn(
                      "w-full min-w-0 rounded-[16px] border border-transparent px-3 py-2.5 pr-9 text-left transition-[border-color,background-color,box-shadow] hover:border-[var(--skill-border)] hover:shadow-[0_4px_14px_rgb(31_38_33_/_5%)]",
                      isSelected
                        ? "border-[var(--skill-accent)]/25 bg-[var(--skill-accent-soft)] shadow-[0_1px_2px_rgb(31_38_33_/_4%)]"
                        : "bg-[#F2EEE6] hover:bg-[#E7E4DB] dark:bg-[var(--skill-card)] dark:hover:bg-[var(--skill-muted)]",
                    )}
                  >
                    <TruncatedTextTooltip
                      text={record.sourceFileName}
                      className="block min-w-0 text-xs font-semibold"
                      tooltipClassName="max-w-md"
                      side="right"
                      align="start"
                    />
                    <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5">
                      <Badge variant={record.replacementCount > 0 ? "success" : "muted"} size="xs">
                        {record.replacementCount} 处替换
                      </Badge>
                      <span className="text-[10px] text-[var(--skill-muted-foreground)]">
                        {record.fieldCount} 个字段
                      </span>
                    </div>
                    {record.outputFileName ? (
                      <TruncatedTextTooltip
                        text={record.outputFileName}
                        tooltipText={record.outputFilePath}
                        className="mt-2 block text-[10px] text-[var(--skill-muted-foreground)]"
                        tooltipClassName="max-w-md"
                        side="right"
                        align="start"
                      />
                    ) : null}
                    <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-[var(--skill-muted-foreground)]">
                      <span>{record.customFieldCount > 0 ? `自定义 ${record.customFieldCount}` : "常用字段"}</span>
                      <span className="shrink-0 tabular-nums">{formatDesensitizedAt(record.desensitizedAt)}</span>
                    </div>
                  </Button>

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => setPendingDelete(record)}
                    disabled={isRunning}
                    className="absolute right-2 top-2 rounded-full text-[var(--skill-muted-foreground)] opacity-0 transition-opacity hover:bg-red-100 hover:text-red-700 group-hover:opacity-100 group-focus-within:opacity-100 dark:hover:bg-red-950/40 dark:hover:text-red-300"
                    tooltip="删除记录"
                    aria-label={`删除 ${record.sourceFileName} 的脱敏记录`}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </Button>
                </article>
              )
            })}
          </div>
        )}
      </div>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setPendingDelete(null)
        }}
      >
        <AlertDialogContent size="sm" className="skills-reference-surface bg-[var(--skill-card)] text-[var(--skill-foreground)]">
          <AlertDialogHeader>
            <AlertDialogTitle>删除脱敏记录？</AlertDialogTitle>
            <AlertDialogDescription className="text-xs leading-5 text-[var(--skill-muted-foreground)]">
              将从当前案件的脱敏历史中删除“{pendingDelete?.sourceFileName}”。原始文件、整理后正文和已生成的脱敏草稿不会被删除。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="border-[var(--skill-border)] bg-[var(--skill-muted)]">
            <AlertDialogCancel
              className="rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] px-4 shadow-none"
              disabled={deleting}
            >
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              className="rounded-full px-4 shadow-none"
              disabled={deleting || isRunning}
              onClick={() => void handleDelete()}
            >
              {deleting ? "删除中..." : "删除记录"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
