import { Check, Loader2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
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
  meta: string
  description: string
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
        status === "active" && "border-primary bg-primary text-primary-foreground shadow-[0_0_0_4px] shadow-primary/10",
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
      meta: `${totalEvidenceFiles} 个文件 · 建议先统一命名`,
      description:
        totalEvidenceFiles > 0
          ? "evidence/ 目录已检测到可处理文件。导入前建议先整理文件名，相关联的材料保持一致命名，例如“备案证明1”“备案证明2”。"
          : "请先在 evidence/ 目录放入原始证据材料。导入前建议先整理文件名，相关联的材料保持一致命名，例如“备案证明1”“备案证明2”。",
      completed: totalEvidenceFiles > 0,
      available: true,
    },
    {
      key: "ocr",
      label: "OCR 预处理",
      shortLabel: "OCR",
      meta:
        phase === "ocr_processing"
          ? `进度 ${ocrProgress.done}/${ocrProgress.total}`
          : isOcrComplete
            ? `已缓存 ${cachedOcrFiles}/${totalEvidenceFiles}`
            : hasAnyOcrData
              ? `已缓存 ${cachedOcrFiles}/${totalEvidenceFiles} · 待处理 ${uncachedOcrFiles}`
              : "尚未生成 OCR 文本",
      description:
        phase === "ocr_processing"
          ? "系统正在逐个读取 evidence/ 中的文件。"
          : isOcrComplete
            ? "OCR 已完整覆盖全部证据文件，可继续录入条目和生成证据表。"
            : hasAnyOcrData
              ? `当前还有 ${uncachedOcrFiles} 个文件未完成 OCR。继续生成证据表会导致匹配范围不完整、摘要缺失或漏掉证据文件。`
              : "先提取全部证据文件的文本，后续匹配才有完整的材料摘要和检索范围。",
      completed: isOcrComplete,
      available: totalEvidenceFiles > 0,
    },
    {
      key: "proof",
      label: "新增证据组和证明条目",
      shortLabel: "证明条目",
      meta: `${totalGroups} 组 / ${totalProofItems} 条`,
      description: totalProofItems > 0 ? "已具备生成证据表所需的结构化输入。" : "请先录入证据组、证明对象和至少一条证明条目。",
      completed: totalProofItems > 0,
      available: isOcrComplete,
    },
    {
      key: "results",
      label: "生成证据表",
      shortLabel: "证据表",
      meta:
        phase === "matching"
          ? `进度 ${matchProgress.done}/${matchProgress.total}`
          : hasResults
            ? "结果已生成"
            : "尚未生成结果",
      description:
        phase === "matching"
          ? "系统正在按证明条目逐条生成证据表结果。"
          : hasResults
            ? "证据表已生成，可继续修订或针对单组补跑。"
            : "完成 OCR 和条目录入后即可生成证据表。",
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

  const summary =
    phase === "ocr_processing"
      ? `OCR 处理中 ${ocrProgress.done}/${ocrProgress.total}`
      : phase === "matching"
        ? `证据表生成中 ${matchProgress.done}/${matchProgress.total}`
        : activeStep
          ? `${activeStep.available ? "下一步" : "等待"}：${activeStep.label}`
          : "流程已完成"

  return (
    <TooltipProvider delay={180}>
      <div className="border-b bg-background/95 backdrop-blur">
        <div className="px-6 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-xs font-medium tracking-[0.16em] text-muted-foreground">处理流程</span>
                <span className="text-xs text-muted-foreground">{summary}</span>
              </div>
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

                return (
                  <Tooltip key={step.key}>
                    <TooltipTrigger
                      render={
                        <button
                          type="button"
                          className="group flex min-w-0 flex-col items-center gap-2 text-center"
                          aria-label={`${step.label}，${getStatusLabel(status)}`}
                        />
                      }
                    >
                      <StepDot status={status} busy={busy} />
                      <span
                        className={cn(
                          "text-[11px] leading-none transition-colors",
                          status === "done" && "text-emerald-700 dark:text-emerald-300",
                          status === "active" && "font-medium text-primary",
                          status === "pending" && "text-muted-foreground",
                          status === "blocked" && "text-muted-foreground/80",
                        )}
                      >
                        {step.shortLabel}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" className="max-w-64">
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-background">{step.label}</span>
                          <Badge variant="contrast" size="xs">
                            {getStatusLabel(status)}
                          </Badge>
                        </div>
                        <div className="text-[11px] text-background/70">{step.meta}</div>
                        <p className="text-[11px] leading-5 text-background/80">{step.description}</p>
                      </div>
                    </TooltipContent>
                  </Tooltip>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </TooltipProvider>
  )
}
