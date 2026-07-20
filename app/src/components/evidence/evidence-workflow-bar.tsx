import { Check, HelpCircle, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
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
  onStartOcr: () => void
  onStartMatching: () => void
}

type StepStatus = "done" | "active" | "pending" | "blocked"
type ActionKey = "ocr" | "matching"

interface WorkflowStep {
  key: "files" | "ocr" | "proof" | "results"
  label: string
  shortLabel: string
  hint?: string
  inlineMeta: string
  completed: boolean
  available: boolean
}

function getPercent(done: number, total: number) {
  if (total <= 0) {
    return 0
  }

  return Math.round((done / total) * 100)
}

function getStatusLabel(status: StepStatus) {
  switch (status) {
    case "done":
      return "已完成"
    case "active":
      return "进行中"
    case "blocked":
      return "前置未满足"
    default:
      return "待开始"
  }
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
  if (activeIndex === index) {
    return "active"
  }

  if (completed) {
    return "done"
  }

  return available ? "pending" : "blocked"
}

function StepDot({
  status,
  busy,
}: {
  status: StepStatus
  busy: boolean
}) {
  return (
    <span
      className={cn(
        "relative flex h-5 w-5 items-center justify-center rounded-full border transition-all",
        status === "done" && "border-emerald-600 bg-emerald-600 text-white",
        status === "active" && "border-primary bg-primary text-primary-foreground shadow-[0_0_0_4px] shadow-foreground/10",
        status === "pending" && "border-border bg-background text-muted-foreground",
        status === "blocked" && "border-dashed border-border bg-muted/40 text-muted-foreground",
      )}
    >
      {busy ? (
        <Loader2 className="h-3 w-3 animate-spin" />
      ) : status === "done" ? (
        <Check className="h-3 w-3" />
      ) : (
        <span
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            status === "active" && "bg-primary-foreground",
            status === "pending" && "bg-muted-foreground",
            status === "blocked" && "bg-muted-foreground/70",
          )}
        />
      )}
    </span>
  )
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
  onStartOcr,
  onStartMatching,
}: EvidenceWorkflowBarProps) {
  const steps: WorkflowStep[] = [
    {
      key: "files",
      label: "导入证据文件",
      shortLabel: "导入文件",
      hint:
        "在 evidence/ 目录放入证据材料。相关联的材料请保持一致命名，例如「备案证明1」「备案证明2」「转账凭证-2024-01」「转账凭证-2024-02」，便于自动匹配和人工复核。",
      inlineMeta: totalEvidenceFiles > 0 ? `${totalEvidenceFiles} 个文件` : "待放入",
      completed: totalEvidenceFiles > 0,
      available: true,
    },
    {
      key: "ocr",
      label: "OCR 预处理",
      shortLabel: "OCR",
      inlineMeta:
        phase === "ocr_processing"
          ? `进度 ${ocrProgress.done}/${ocrProgress.total}`
          : isOcrComplete
            ? `已覆盖 ${cachedOcrFiles}/${totalEvidenceFiles}`
            : totalEvidenceFiles === 0
              ? "待导入"
              : hasAnyOcrData
                ? `待处理 ${uncachedOcrFiles}`
                : "待开始",
      completed: isOcrComplete,
      available: totalEvidenceFiles > 0,
    },
    {
      key: "proof",
      label: "新增证据组和证明条目",
      shortLabel: "证明条目",
      inlineMeta:
        totalProofItems > 0
          ? `${totalGroups} 组 / ${totalProofItems} 条`
          : isOcrComplete
            ? "待录入"
            : "待 OCR",
      completed: totalProofItems > 0,
      available: isOcrComplete,
    },
    {
      key: "results",
      label: "生成证据表",
      shortLabel: "证据表",
      inlineMeta:
        phase === "matching"
          ? `进度 ${matchProgress.done}/${matchProgress.total}`
          : hasResults
            ? "已生成"
            : isOcrComplete && totalProofItems > 0
              ? "待开始"
              : "待条目",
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
  const activeStep = activeIndex >= 0 ? steps[activeIndex] : null
  const completedStepsCount = steps.filter((step) => step.completed).length
  const progressValue =
    phase === "ocr_processing"
      ? getPercent(ocrProgress.done, ocrProgress.total)
      : phase === "matching"
        ? getPercent(matchProgress.done, matchProgress.total)
        : Math.round((completedStepsCount / steps.length) * 100)

  const primaryAction =
    phase === "ocr_processing"
      ? {
          key: "ocr" as ActionKey,
          label: `OCR ${ocrProgress.done}/${ocrProgress.total}`,
          disabled: true,
        }
      : phase === "matching"
        ? {
            key: "matching" as ActionKey,
            label: `生成 ${matchProgress.done}/${matchProgress.total}`,
            disabled: true,
          }
        : totalEvidenceFiles > 0 && !isOcrComplete
          ? {
              key: "ocr" as ActionKey,
              label: "开始 OCR",
              disabled: false,
            }
          : isOcrComplete && totalProofItems > 0 && !hasResults
            ? {
                key: "matching" as ActionKey,
                label: "生成证据表",
                disabled: false,
              }
            : null

  const guidanceLeader =
    phase === "ocr_processing" || phase === "matching"
      ? "进行中"
      : activeStep
        ? activeStep.available
          ? "下一步"
          : "等待"
        : null

  return (
    <TooltipProvider delay={180}>
      <div className="border-b bg-background/95 backdrop-blur">
        <div className="px-6 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-xs font-medium tracking-[0.16em] text-muted-foreground">处理流程</span>
              {activeStep && guidanceLeader ? (
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                  <span className="text-xs text-muted-foreground">{guidanceLeader}：</span>
                  <span className="text-sm font-medium text-foreground">{activeStep.label}</span>
                </div>
              ) : (
                <span className="text-sm font-medium text-emerald-600 dark:text-emerald-400">流程已完成</span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-3">
              <span className="text-xs font-medium tabular-nums text-muted-foreground">{progressValue}%</span>
              {primaryAction ? (
                <Button
                  type="button"
                  size="sm"
                  variant={primaryAction.disabled ? "outline" : "default"}
                  disabled={primaryAction.disabled}
                  onClick={primaryAction.key === "ocr" ? onStartOcr : onStartMatching}
                >
                  {primaryAction.disabled ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  {primaryAction.label}
                </Button>
              ) : null}
            </div>
          </div>

          <div className="relative mt-3">
            <div className="absolute left-3 right-3 top-2.5 h-px bg-border" />
            <div
              className={cn(
                "absolute left-3 top-2.5 h-px transition-all duration-300 ease-out",
                progressValue >= 100 ? "bg-emerald-500" : "bg-primary",
              )}
              style={{
                width: `calc((100% - 1.5rem) * ${progressValue / 100})`,
              }}
            />

            <div className="grid grid-cols-4 gap-2">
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
                const isActive = status === "active"

                return (
                  <div
                    key={step.key}
                    role="group"
                    aria-current={isActive ? "step" : undefined}
                    aria-label={`${step.label}，${getStatusLabel(status)}`}
                    className="flex min-w-0 flex-col items-center gap-1.5 text-center"
                  >
                    <StepDot status={status} busy={busy} />
                    <span
                      className={cn(
                        "flex items-center justify-center gap-1 text-[11px] leading-none transition-colors",
                        status === "done" && "text-emerald-700 dark:text-emerald-300",
                        status === "active" && "font-medium text-emphasis",
                        status === "pending" && "text-muted-foreground",
                        status === "blocked" && "text-muted-foreground/80",
                      )}
                    >
                      {step.shortLabel}
                      {step.hint ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button unstyled
                                variant="ghost"
                                type="button"
                                className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full text-muted-foreground/70 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                aria-label={`${step.shortLabel}使用说明`}
                              />
                            }
                          >
                            <HelpCircle className="h-3.5 w-3.5" />
                          </TooltipTrigger>
                          <TooltipContent side="bottom" className="max-w-72 text-[11px] leading-5">
                            {step.hint}
                          </TooltipContent>
                        </Tooltip>
                      ) : null}
                    </span>
                    <span
                      className={cn(
                        "text-[10px] leading-none tabular-nums transition-colors",
                        status === "done" && "text-emerald-600/80 dark:text-emerald-400/80",
                        status === "active" && "text-emphasis/90",
                        status === "pending" && "text-muted-foreground/80",
                        status === "blocked" && "text-muted-foreground/60",
                      )}
                    >
                      {step.inlineMeta}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </TooltipProvider>
  )
}
