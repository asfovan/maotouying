import { useEffect, useState } from "react"
import { Check, Loader2, ShieldOff, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { ScrollArea } from "@/components/ui/scroll-area"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import { cn } from "@/lib/utils"

export type DocumentDesensitizationPhase =
  | "idle"
  | "configuring"
  | "reading"
  | "redacting"
  | "organizing"
  | "saving"
  | "done"
  | "error"

interface DocumentDesensitizationProgressProps {
  phase: DocumentDesensitizationPhase
  fileLabel: string
  message: string
  startedAt: number | null
  onCancel: () => void
}

const DESENSITIZATION_STEPS = [
  { key: "reading", label: "读取与整理", description: "读取正文并复用可用的 OCR 缓存" },
  { key: "redacting", label: "识别敏感实体", description: "按已启用字段提取需要处理的内容" },
  { key: "organizing", label: "应用本地替换", description: "保持原有结构并执行确定性替换" },
  { key: "saving", label: "保存脱敏草稿", description: "写入案件草稿并登记历史记录" },
] as const

const PHASE_PROGRESS: Partial<Record<DocumentDesensitizationPhase, number>> = {
  reading: 18,
  redacting: 55,
  organizing: 78,
  saving: 94,
  done: 100,
}

function getStepStatus(
  stepKey: (typeof DESENSITIZATION_STEPS)[number]["key"],
  phase: DocumentDesensitizationPhase,
) {
  const order = DESENSITIZATION_STEPS.map((step) => step.key)
  const currentIndex = order.indexOf(phase as (typeof DESENSITIZATION_STEPS)[number]["key"])
  const stepIndex = order.indexOf(stepKey)

  if (phase === stepKey) return "current"
  if (phase === "done" || currentIndex > stepIndex) return "done"
  return "pending"
}

function formatElapsed(ms: number) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes === 0) return `${seconds} 秒`
  return `${minutes} 分 ${seconds} 秒`
}

export function DocumentDesensitizationProgress({
  phase,
  fileLabel,
  message,
  startedAt,
  onCancel,
}: DocumentDesensitizationProgressProps) {
  const [elapsed, setElapsed] = useState(0)
  const currentStepIndex = Math.max(0, DESENSITIZATION_STEPS.findIndex((step) => step.key === phase))
  const percent = PHASE_PROGRESS[phase] ?? 0

  useEffect(() => {
    if (!startedAt) {
      setElapsed(0)
      return
    }

    const tick = () => setElapsed(Date.now() - startedAt)
    tick()
    const id = window.setInterval(tick, 1000)
    return () => window.clearInterval(id)
  }, [startedAt])

  return (
    <ScrollArea
      fadeEdges
      className="skills-reference-surface h-full min-h-0 bg-[var(--skill-canvas)] text-[var(--skill-foreground)] [--scroll-fade-color:var(--skill-canvas)]"
    >
      <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-4 px-4 py-4 sm:px-6 lg:px-8">
        <header className="flex min-w-0 flex-col gap-3 border-b border-[var(--skill-border)] pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--skill-icon-surface)] text-[var(--skill-icon)]">
              <ShieldOff className="size-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-semibold tracking-tight">文档脱敏</h1>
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
            停止任务
          </Button>
        </header>

        <section className="rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] p-4 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] sm:p-5">
          <div className="flex min-w-0 items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold tracking-[0.16em] text-[var(--skill-accent)]">
                STEP {currentStepIndex + 1} / {DESENSITIZATION_STEPS.length}
              </p>
              <h2 className="mt-1 text-sm font-semibold">{DESENSITIZATION_STEPS[currentStepIndex]?.label}</h2>
              <p className="mt-1 break-words text-xs leading-5 text-[var(--skill-muted-foreground)]">{message}</p>
            </div>
            <Loader2 className="mt-1 size-5 shrink-0 animate-spin text-[var(--skill-accent)]" aria-hidden="true" />
          </div>
          <Progress
            value={percent}
            className="mt-4 h-2 bg-[var(--skill-muted)] [&_[data-slot=progress-indicator]]:bg-[var(--skill-accent)]"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--skill-muted-foreground)]">
            <span>任务在后台持续执行，可切换到其他页面</span>
            <span className="flex items-center gap-3 tabular-nums">
              {startedAt ? <span>已耗时 {formatElapsed(elapsed)}</span> : null}
              <span>{percent}%</span>
            </span>
          </div>
        </section>

        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {DESENSITIZATION_STEPS.map((step, index) => {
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
          停止后会保留已经建立的共享 OCR 或正文缓存，但不会生成不完整的脱敏草稿和历史记录。
        </p>
      </div>
    </ScrollArea>
  )
}
