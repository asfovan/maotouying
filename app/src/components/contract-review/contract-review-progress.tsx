import { Check, FileSearch, Loader2, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { ScrollArea } from "@/components/ui/scroll-area"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import { cn } from "@/lib/utils"

export type ContractReviewPhase =
  | "idle"
  | "configuring"
  | "analyzing_elements"
  | "analyzing_risks"
  | "analyzing_summary"
  | "done"
  | "error"

interface ContractReviewProgressProps {
  phase: ContractReviewPhase
  fileLabel: string
  message: string
  onCancel: () => void
}

const REVIEW_STEPS = [
  { key: "analyzing_elements", label: "提取合同要素", description: "识别主体、标的、金额、期限与核心义务" },
  { key: "analyzing_risks", label: "扫描风险条款", description: "按代理立场和关注项定位风险并生成建议" },
  { key: "analyzing_summary", label: "生成综合评估", description: "汇总风险等级和优先处理事项" },
] as const

const PHASE_PROGRESS: Partial<Record<ContractReviewPhase, number>> = {
  analyzing_elements: 28,
  analyzing_risks: 62,
  analyzing_summary: 90,
  done: 100,
}

function getStepStatus(stepKey: (typeof REVIEW_STEPS)[number]["key"], phase: ContractReviewPhase) {
  const analyzingOrder = REVIEW_STEPS.map((step) => step.key)
  const currentIndex = analyzingOrder.indexOf(phase as (typeof REVIEW_STEPS)[number]["key"])
  const stepIndex = analyzingOrder.indexOf(stepKey)
  if (phase === stepKey) return "current"
  if (phase === "done" || currentIndex > stepIndex) return "done"
  return "pending"
}

export function ContractReviewProgress({ phase, fileLabel, message, onCancel }: ContractReviewProgressProps) {
  const currentStepIndex = Math.max(0, REVIEW_STEPS.findIndex((step) => step.key === phase))

  return (
    <ScrollArea
      fadeEdges
      className="skills-reference-surface h-full min-h-0 bg-[var(--skill-canvas)] text-[var(--skill-foreground)] [--scroll-fade-color:var(--skill-canvas)]"
    >
      <div className="mx-auto flex w-full max-w-[960px] flex-col gap-4 px-4 py-4 sm:px-6 lg:px-8">
        <header className="flex min-w-0 flex-col gap-3 border-b border-[var(--skill-border)] pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--skill-icon-surface)] text-[var(--skill-icon)]">
              <FileSearch className="size-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-semibold tracking-tight">合同审查</h1>
                <Badge variant="warning" size="xs">处理中</Badge>
              </div>
              <TruncatedTextTooltip
                text={fileLabel}
                className="mt-0.5 block max-w-2xl text-xs text-[var(--skill-muted-foreground)]"
                tooltipClassName="max-w-xl"
                align="start"
              />
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onCancel}
            className="h-8 shrink-0 rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] px-3 text-xs shadow-none"
          >
            <X className="size-3.5" aria-hidden="true" />
            取消审查
          </Button>
        </header>

        <section className="rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] p-4 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] sm:p-5">
          <div className="flex min-w-0 items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold tracking-[0.16em] text-[var(--skill-accent)]">
                STEP {currentStepIndex + 1} / {REVIEW_STEPS.length}
              </p>
              <h2 className="mt-1 text-sm font-semibold">{REVIEW_STEPS[currentStepIndex]?.label}</h2>
              <p className="mt-1 text-xs leading-5 text-[var(--skill-muted-foreground)]">{message}</p>
            </div>
            <Loader2 className="mt-1 size-5 shrink-0 animate-spin text-[var(--skill-accent)]" aria-hidden="true" />
          </div>
          <Progress
            value={PHASE_PROGRESS[phase] ?? 0}
            className="mt-4 h-2 bg-[var(--skill-muted)] [&_[data-slot=progress-indicator]]:bg-[var(--skill-accent)]"
          />
          <div className="mt-2 flex items-center justify-between text-[11px] text-[var(--skill-muted-foreground)]">
            <span>当前任务在后台持续执行</span>
            <span className="tabular-nums">{PHASE_PROGRESS[phase] ?? 0}%</span>
          </div>
        </section>

        <section className="grid gap-3 md:grid-cols-3">
          {REVIEW_STEPS.map((step, index) => {
            const status = getStepStatus(step.key, phase)
            return (
              <article
                key={step.key}
                className={cn(
                  "min-w-0 rounded-[18px] border p-4 transition-colors",
                  status === "current" && "border-[var(--skill-accent)]/35 bg-[var(--skill-accent-soft)]",
                  status === "done" && "border-emerald-200 bg-emerald-50 dark:border-emerald-900/50 dark:bg-emerald-950/20",
                  status === "pending" && "border-[var(--skill-border)] bg-[var(--skill-card)]",
                )}
              >
                <div className="flex items-center justify-between gap-3">
                  <span
                    className={cn(
                      "flex size-7 items-center justify-center rounded-full text-[10px] font-semibold",
                      status === "current" && "bg-[var(--skill-accent)] text-[var(--skill-accent-foreground)]",
                      status === "done" && "bg-emerald-600 text-white",
                      status === "pending" && "bg-[var(--skill-muted)] text-[var(--skill-muted-foreground)]",
                    )}
                  >
                    {status === "done" ? <Check className="size-3.5" aria-hidden="true" /> : index + 1}
                  </span>
                  <span className="text-[10px] text-[var(--skill-muted-foreground)]">
                    {status === "current" ? "正在执行" : status === "done" ? "已完成" : "等待开始"}
                  </span>
                </div>
                <h3 className="mt-3 text-xs font-semibold">{step.label}</h3>
                <p className="mt-1 text-[11px] leading-5 text-[var(--skill-muted-foreground)]">{step.description}</p>
              </article>
            )
          })}
        </section>

        <p className="px-1 text-[11px] leading-5 text-[var(--skill-muted-foreground)]">
          取消后会返回配置页；已完成的中间分析不会生成历史记录，也不会覆盖原合同文件。
        </p>
      </div>
    </ScrollArea>
  )
}
