import { Loader2 } from "lucide-react"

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
}

const REVIEW_STEPS = [
  { key: "analyzing_elements", label: "提取合同要素" },
  { key: "analyzing_risks", label: "扫描风险条款" },
  { key: "analyzing_summary", label: "生成综合评估" },
] as const

function getStepStatus(
  stepKey: (typeof REVIEW_STEPS)[number]["key"],
  phase: ContractReviewPhase,
) {
  const order: ContractReviewPhase[] = [
    "idle",
    "configuring",
    "analyzing_elements",
    "analyzing_risks",
    "analyzing_summary",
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

export function ContractReviewProgress({
  phase,
  fileLabel,
  message,
}: ContractReviewProgressProps) {
  return (
    <div className="h-full overflow-y-auto p-8">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <div className="rounded-2xl border bg-card p-6 shadow-sm">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
            <div className="space-y-2">
              <h1 className="text-3xl font-semibold tracking-tight">合同审查进行中</h1>
              <p className="text-sm text-muted-foreground">文件：{fileLabel}</p>
              <p className="text-sm text-foreground">{message}</p>
            </div>
          </div>
        </div>

        <div className="space-y-3 rounded-2xl border bg-card p-6 shadow-sm">
          {REVIEW_STEPS.map((step, index) => {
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
                {status === "current" ? <Loader2 className="h-4 w-4 animate-spin text-primary" /> : null}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
