import { useEffect, useState } from "react"
import { Loader2, Square } from "lucide-react"
import { Button } from "@/components/ui/button"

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
  { key: "reading", label: "读取文档正文" },
  { key: "redacting", label: "抽取敏感实体" },
  { key: "organizing", label: "应用本地替换" },
  { key: "saving", label: "保存草稿文件" },
] as const

function getStepStatus(
  stepKey: (typeof DESENSITIZATION_STEPS)[number]["key"],
  phase: DocumentDesensitizationPhase,
) {
  const order: DocumentDesensitizationPhase[] = [
    "idle",
    "configuring",
    "reading",
    "redacting",
    "organizing",
    "saving",
    "done",
    "error",
  ]
  const currentIndex = order.indexOf(phase)
  const stepIndex = order.indexOf(stepKey)

  if (phase === stepKey) {
    return "current"
  }

  if (currentIndex > stepIndex && phase !== "error") {
    return "done"
  }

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
    <div className="h-full overflow-y-auto p-8">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <div className="rounded-2xl border bg-card p-6 shadow-sm">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
              <div className="space-y-2">
                <h1 className="text-3xl font-semibold tracking-tight">文档脱敏进行中</h1>
                <p className="text-sm text-muted-foreground">文件：{fileLabel}</p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                  <span className="text-foreground">{message}</span>
                  {startedAt ? (
                    <span className="tabular-nums text-muted-foreground">
                      已耗时 {formatElapsed(elapsed)}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
            <Button type="button" variant="outline" onClick={onCancel}>
              <Square className="h-4 w-4" />
              停止
            </Button>
          </div>
        </div>

        <div className="space-y-3 rounded-2xl border bg-card p-6 shadow-sm">
          {DESENSITIZATION_STEPS.map((step, index) => {
            const status = getStepStatus(step.key, phase)
            return (
              <div
                key={step.key}
                className={`flex items-center gap-3 rounded-xl border px-4 py-3 ${
                  status === "current"
                    ? "border-primary bg-primary/5"
                    : status === "done"
                      ? "border-emerald-200 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/30"
                      : "border-dashed bg-muted/30"
                }`}
              >
                <div
                  className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-medium ${
                    status === "current"
                      ? "bg-primary text-primary-foreground"
                      : status === "done"
                        ? "bg-emerald-600 text-white"
                        : "bg-muted text-muted-foreground"
                  }`}
                >
                  {index + 1}
                </div>
                <div className="flex-1">
                  <div className="font-medium text-foreground">{step.label}</div>
                  <div className="text-sm text-muted-foreground">
                    {status === "current"
                      ? "正在执行"
                      : status === "done"
                        ? "已完成"
                        : "等待开始"}
                  </div>
                </div>
                {status === "current" ? (
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                ) : null}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
