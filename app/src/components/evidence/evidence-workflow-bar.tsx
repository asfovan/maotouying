import { Check, Loader2, PanelLeftClose, PanelLeftOpen } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import type { EvidenceBookPhase } from "@/stores/evidence-book-store"

interface EvidenceWorkflowBarProps {
  totalEvidenceFiles: number
  cachedOcrFiles: number
  hasAnyOcrData: boolean
  isOcrComplete: boolean
  totalGroups: number
  totalProofItems: number
  hasResults: boolean
  phase: EvidenceBookPhase
  ocrProgress: { done: number; total: number }
  matchProgress: { done: number; total: number }
  uncachedOcrFiles: number
  evidenceFilesCollapsed: boolean
  evidenceFilesSidebarId: string
  onToggleEvidenceFiles: () => void
}

type StepStatus = "done" | "active" | "pending" | "blocked"

interface WorkflowStep {
  key: "files" | "ocr" | "proof" | "results"
  label: string
  hint?: string
  meta: string
  completed: boolean
  available: boolean
}

function getPercent(done: number, total: number) {
  return total > 0 ? Math.round((done / total) * 100) : 0
}

function getStepStatus({
  index,
  activeIndex,
  completed,
  available,
}: {
  index: number
  activeIndex: number
  completed: boolean
  available: boolean
}): StepStatus {
  if (activeIndex === index) return "active"
  if (completed) return "done"
  return available ? "pending" : "blocked"
}

function getStatusLabel(status: StepStatus) {
  switch (status) {
    case "done":
      return "已完成"
    case "active":
      return "当前阶段"
    case "pending":
      return "待处理"
    case "blocked":
      return "等待前置步骤"
  }
}

export function EvidenceWorkflowBar({
  totalEvidenceFiles,
  cachedOcrFiles,
  hasAnyOcrData,
  isOcrComplete,
  totalGroups,
  totalProofItems,
  hasResults,
  phase,
  ocrProgress,
  matchProgress,
  uncachedOcrFiles,
  evidenceFilesCollapsed,
  evidenceFilesSidebarId,
  onToggleEvidenceFiles,
}: EvidenceWorkflowBarProps) {
  const steps: WorkflowStep[] = [
    {
      key: "files",
      label: "导入文件",
      hint: "在 evidence/ 目录放入证据材料；同主题文件建议保持连续且一致的命名。",
      meta: totalEvidenceFiles > 0 ? `${totalEvidenceFiles} 个文件` : "等待导入",
      completed: totalEvidenceFiles > 0,
      available: true,
    },
    {
      key: "ocr",
      label: "OCR 预处理",
      meta:
        phase === "ocr_processing"
          ? `${ocrProgress.done}/${ocrProgress.total}`
          : isOcrComplete
            ? `已覆盖 ${cachedOcrFiles}/${totalEvidenceFiles}`
            : totalEvidenceFiles === 0
              ? "等待文件"
              : hasAnyOcrData
                ? `待处理 ${uncachedOcrFiles}`
                : "尚未开始",
      completed: isOcrComplete,
      available: totalEvidenceFiles > 0,
    },
    {
      key: "proof",
      label: "证明条目",
      meta: totalProofItems > 0 ? `${totalGroups} 组 · ${totalProofItems} 条` : isOcrComplete ? "等待录入" : "等待 OCR",
      completed: totalProofItems > 0,
      available: isOcrComplete,
    },
    {
      key: "results",
      label: "生成证据表",
      meta:
        phase === "matching"
          ? `${matchProgress.done}/${matchProgress.total}`
          : hasResults
            ? "已生成"
            : isOcrComplete && totalProofItems > 0
              ? "可以生成"
              : "等待条目",
      completed: hasResults,
      available: isOcrComplete && totalProofItems > 0,
    },
  ]

  const activeIndex =
    phase === "ocr_processing"
      ? 1
      : phase === "matching"
        ? 3
        : steps.findIndex((step) => !step.completed)
  const completedStepsCount = steps.filter((step) => step.completed).length
  const progressValue =
    phase === "ocr_processing"
      ? Math.min(49, 25 + Math.round(getPercent(ocrProgress.done, ocrProgress.total) / 4))
      : phase === "matching"
        ? Math.min(99, 75 + Math.round(getPercent(matchProgress.done, matchProgress.total) / 4))
        : Math.round((completedStepsCount / steps.length) * 100)

  const evidenceFilesToggleLabel = evidenceFilesCollapsed
    ? "展开证据文件"
    : "折叠证据文件"

  return (
    <TooltipProvider delay={180}>
      <div className="shrink-0 border-b border-[var(--skill-border)] bg-[var(--skill-canvas)]">
        <header className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 px-4 py-2 sm:px-6">
          <Button
            variant="ghost"
            size="icon-sm"
            type="button"
            onClick={onToggleEvidenceFiles}
            aria-controls={evidenceFilesSidebarId}
            aria-expanded={!evidenceFilesCollapsed}
            aria-label={evidenceFilesToggleLabel}
            tooltip={evidenceFilesToggleLabel}
            tooltipSide="bottom"
            className="rounded-full text-[var(--skill-muted-foreground)] hover:bg-[var(--skill-muted)] hover:text-[var(--skill-foreground)]"
          >
            {evidenceFilesCollapsed ? (
              <PanelLeftOpen className="size-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="size-4" aria-hidden="true" />
            )}
          </Button>

          <div className="min-w-0">
            <div className="relative mx-2 h-8">
              <Progress
                value={progressValue}
                aria-label="证据处理总进度"
                className={cn(
                  "absolute inset-x-0 bottom-[7px] h-1.5 bg-[var(--skill-muted)] [&_[data-slot=progress-indicator]]:bg-[var(--skill-accent)]",
                  hasResults && "[&_[data-slot=progress-indicator]]:bg-emerald-600",
                )}
              />
              <ol className="absolute inset-0 grid grid-cols-4" aria-label="证据处理阶段">
                {steps.map((step, index) => {
                  const status = getStepStatus({
                    index,
                    activeIndex,
                    completed: step.completed,
                    available: step.available,
                  })
                  const busy =
                    (step.key === "ocr" && phase === "ocr_processing") ||
                    (step.key === "results" && phase === "matching")

                  return (
                    <li key={step.key} className="relative min-w-0">
                      <span
                        className={cn(
                          "absolute inset-x-2 top-0 truncate text-center text-[10px] leading-4",
                          status === "done" && "font-medium text-emerald-700 dark:text-emerald-300",
                          status === "active" && "font-medium text-[var(--skill-foreground)]",
                          status === "pending" && "text-[var(--skill-muted-foreground)]",
                          status === "blocked" && "text-[var(--skill-muted-foreground)]/65",
                        )}
                      >
                        {step.label}
                      </span>

                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              unstyled
                              type="button"
                              aria-current={status === "active" ? "step" : undefined}
                              aria-label={`${step.label}，${getStatusLabel(status)}，${step.meta}`}
                              className={cn(
                                "absolute right-0 bottom-0 z-10 flex size-[18px] translate-x-1/2 items-center justify-center rounded-full border text-[9px] font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-[var(--skill-accent)]/35",
                                status === "done" && "border-emerald-600 bg-emerald-600 text-white",
                                status === "active" && "border-[var(--skill-accent)] bg-[var(--skill-accent)] text-[var(--skill-accent-foreground)] shadow-[0_0_0_3px_var(--skill-canvas)]",
                                status === "pending" && "border-[var(--skill-border-strong)] bg-[var(--skill-card)] text-[var(--skill-muted-foreground)]",
                                status === "blocked" && "border-dashed border-[var(--skill-border-strong)] bg-[var(--skill-muted)] text-[var(--skill-muted-foreground)]",
                              )}
                            />
                          }
                        >
                          {busy ? (
                            <Loader2 className="size-2.5 animate-spin" aria-hidden="true" />
                          ) : status === "done" ? (
                            <Check className="size-2.5" aria-hidden="true" />
                          ) : (
                            index + 1
                          )}
                        </TooltipTrigger>
                        <TooltipContent side="bottom" className="max-w-72 flex-col items-start gap-0.5 text-[11px] leading-5">
                          <span className="font-medium">{step.label} · {getStatusLabel(status)}</span>
                          <span className="text-background/80">{step.meta}</span>
                          {step.hint ? <span className="text-background/70">{step.hint}</span> : null}
                        </TooltipContent>
                      </Tooltip>
                    </li>
                  )
                })}
              </ol>
            </div>
          </div>
        </header>
      </div>
    </TooltipProvider>
  )
}
