import { useEffect, useState } from "react"
import { FileClock, PanelLeftClose, Trash2 } from "lucide-react"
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
import { ScrollArea } from "@/components/ui/scroll-area"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import {
  deleteContractReviewRecord,
  readContractReviewHistory,
  type ContractReviewHistoryRecord,
} from "@/lib/contract-review-history"
import {
  CONTRACT_PERSPECTIVE_LABELS,
  CONTRACT_TYPE_LABELS,
} from "@/lib/contract-review-prompts"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import { useContractReviewStore } from "@/stores/contract-review-store"

const RISK_META: Record<ContractReviewHistoryRecord["overallAssessment"], {
  label: string
  variant: "destructive" | "warning" | "success"
}> = {
  high_risk: { label: "高风险", variant: "destructive" },
  medium_risk: { label: "中风险", variant: "warning" },
  low_risk: { label: "低风险", variant: "success" },
}

function formatReviewedAt(value: string) {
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

export function ContractReviewHistorySidebar({
  onToggleCollapsed,
}: {
  onToggleCollapsed?: () => void
}) {
  const currentCase = useAppStore((state) => state.currentCase)
  const setContractReviewFile = useAppStore((state) => state.setContractReviewFile)
  const contractReviewFile = useAppStore((state) => state.contractReviewFile)
  const phase = useContractReviewStore((state) => state.phase)
  const loadFromHistory = useContractReviewStore((state) => state.loadFromHistory)

  const [records, setRecords] = useState<ContractReviewHistoryRecord[]>([])
  const [pendingDelete, setPendingDelete] = useState<ContractReviewHistoryRecord | null>(null)
  const [deleting, setDeleting] = useState(false)

  async function load() {
    if (!currentCase) {
      setRecords([])
      return
    }

    const index = await readContractReviewHistory(currentCase.path)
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
    if (!currentCase || !pendingDelete) {
      return
    }

    setDeleting(true)
    try {
      await deleteContractReviewRecord(currentCase.path, pendingDelete.id)
      setPendingDelete(null)
      await load()
    } finally {
      setDeleting(false)
    }
  }

  function handleSelect(record: ContractReviewHistoryRecord) {
    loadFromHistory(record)
    setContractReviewFile(record.contractFilePath)
  }

  if (!currentCase) {
    return (
      <div className="skills-reference-surface flex h-full flex-col bg-[var(--skill-canvas)] text-[var(--skill-muted-foreground)]">
        <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--skill-border)] px-3">
          <div className="flex min-w-0 items-center gap-2">
            <FileClock className="size-4 shrink-0 text-[var(--skill-icon)]" aria-hidden="true" />
            <h2 className="truncate text-xs font-semibold">审查历史</h2>
          </div>
          {onToggleCollapsed ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="rounded-full text-[var(--skill-muted-foreground)]"
              onClick={onToggleCollapsed}
              aria-controls="contract-review-history-sidebar"
              aria-expanded="true"
              aria-label="折叠审查历史"
              tooltip="折叠审查历史"
              tooltipSide="right"
            >
              <PanelLeftClose className="size-4" aria-hidden="true" />
            </Button>
          ) : null}
        </header>
        <div className="flex flex-1 items-center justify-center px-4 text-center text-sm">未打开案件</div>
      </div>
    )
  }

  return (
    <div className="skills-reference-surface flex h-full min-h-0 flex-col bg-[var(--skill-canvas)] text-[var(--skill-foreground)]">
      <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--skill-border)] px-3">
        <div className="flex min-w-0 items-center gap-2">
          <FileClock className="size-4 shrink-0 text-[var(--skill-icon)]" aria-hidden="true" />
          <h2 className="truncate text-xs font-semibold">审查历史</h2>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Badge variant="muted" size="xs">{records.length}</Badge>
          {onToggleCollapsed ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="rounded-full text-[var(--skill-muted-foreground)]"
              onClick={onToggleCollapsed}
              aria-controls="contract-review-history-sidebar"
              aria-expanded="true"
              tooltip="折叠审查历史"
              tooltipSide="right"
            >
              <PanelLeftClose className="size-4" aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </header>

      {records.length === 0 ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-3">
          <div className="rounded-[18px] border border-dashed border-[var(--skill-border-strong)] bg-[#F2EEE6] px-4 py-6 text-center dark:bg-[var(--skill-card)]">
            <FileClock className="mx-auto size-5 text-[var(--skill-muted-foreground)]" aria-hidden="true" />
            <p className="mt-2 text-xs font-medium">暂无审查记录</p>
            <p className="mt-1 text-[11px] leading-5 text-[var(--skill-muted-foreground)]">
              在材料面板右键 PDF 或 DOCX 文件，选择“合同审查”。
            </p>
          </div>
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-2 p-2.5">
            {records.map((record) => {
              const isSelected = contractReviewFile === record.contractFilePath
              const risk = RISK_META[record.overallAssessment]

              return (
                <article key={record.id} className="group relative min-w-0">
                  <Button
                    unstyled
                    type="button"
                    onClick={() => handleSelect(record)}
                    className={cn(
                      "w-full min-w-0 rounded-[16px] border border-dashed px-3 py-2.5 pr-9 text-left transition-[border-color,background-color]",
                      isSelected
                        ? "border-[var(--skill-border-strong)] bg-[#EEEEEA] dark:bg-[var(--skill-muted)]"
                        : "border-[var(--skill-border)] bg-transparent hover:border-[var(--skill-border-strong)] hover:bg-[#F4F3EF] dark:hover:bg-[var(--skill-muted)]",
                    )}
                  >
                    <TruncatedTextTooltip
                      text={record.contractFileName}
                      className="block min-w-0 text-xs font-semibold"
                      tooltipClassName="max-w-md"
                      side="right"
                      align="start"
                    />
                    <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5">
                      <Badge variant={risk.variant} size="xs">{risk.label}</Badge>
                      <span className="text-[10px] text-[var(--skill-muted-foreground)]">{record.riskCount} 项风险</span>
                    </div>
                    <div className="mt-2 flex min-w-0 items-center gap-1.5 text-[10px] text-[var(--skill-muted-foreground)]">
                      <span className="truncate">{CONTRACT_TYPE_LABELS[record.contractType]}</span>
                      <span aria-hidden="true">·</span>
                      <span className="shrink-0">{CONTRACT_PERSPECTIVE_LABELS[record.perspective]}</span>
                    </div>
                    <div className="mt-1 text-[10px] tabular-nums text-[var(--skill-muted-foreground)]">
                      {formatReviewedAt(record.reviewedAt)}
                    </div>
                  </Button>

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => setPendingDelete(record)}
                    className="absolute right-2 top-2 rounded-full text-[var(--skill-muted-foreground)] opacity-0 transition-opacity hover:bg-red-100 hover:text-red-700 group-hover:opacity-100 group-focus-within:opacity-100 dark:hover:bg-red-950/40 dark:hover:text-red-300"
                    tooltip="删除记录"
                    aria-label={`删除 ${record.contractFileName}`}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </Button>
                </article>
              )
            })}
          </div>
        </ScrollArea>
      )}

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setPendingDelete(null)
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>删除审查记录？</AlertDialogTitle>
            <AlertDialogDescription>
              将从当前案件的合同审查历史中删除“{pendingDelete?.contractFileName}”。此操作不会删除原合同文件。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction disabled={deleting} onClick={() => void handleDelete()}>
              {deleting ? "删除中..." : "删除记录"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
