import { useEffect, useState } from "react"
import { CheckCircle2, Loader2, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import type { MatchLogEntry } from "@/stores/evidence-book-store"

interface EvidenceBookProgressProps {
  type: "ocr" | "matching"
  done: number
  total: number
  current: string
  matchLog?: MatchLogEntry[]
  startTime?: number | null
  onCancel: () => void
}

function formatElapsed(ms: number) {
  const totalSeconds = Math.floor(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes === 0) return `${seconds} 秒`
  return `${minutes} 分 ${seconds} 秒`
}

export function EvidenceBookProgress({
  type,
  done,
  total,
  current,
  matchLog,
  startTime,
  onCancel,
}: EvidenceBookProgressProps) {
  const [elapsed, setElapsed] = useState(0)

  useEffect(() => {
    if (!startTime) return
    const tick = () => setElapsed(Date.now() - startTime)
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [startTime])

  const title = type === "ocr" ? "正在识别证据文件…" : "正在匹配证明条目…"
  const subtitle = type === "ocr" ? "OCR 预处理会逐个读取 evidence/ 中的文件。" : "系统会逐条生成证据表条目，并保留待补充占位行。"
  const currentLabel = type === "ocr" ? "当前文件" : "当前条目"
  const percent = total > 0 ? Math.round((done / total) * 100) : 0

  return (
    <div className="h-full overflow-y-auto p-8">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <div className="rounded-2xl border bg-card p-6 shadow-sm">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
            <div className="space-y-2">
              <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
              <p className="text-sm text-muted-foreground">{subtitle}</p>
            </div>
          </div>
        </div>

        <div className="space-y-4 rounded-2xl border bg-card p-6 shadow-sm">
          <div className="flex items-center justify-between gap-4 text-sm">
            <span className="text-muted-foreground">
              进度：{done} / {total}
            </span>
            <div className="flex items-center gap-3">
              {startTime && (
                <span className="tabular-nums text-muted-foreground">已耗时 {formatElapsed(elapsed)}</span>
              )}
              <span className="font-medium text-foreground">{percent}%</span>
            </div>
          </div>
          <Progress value={percent} className="h-2.5" />
          <div className="rounded-xl bg-muted/40 p-4 text-sm">
            <div className="text-xs text-muted-foreground">{currentLabel}</div>
            <div className="mt-1 break-all font-medium text-foreground">{current || "准备中…"}</div>
          </div>
          <div className="flex justify-end">
            <Button type="button" variant="outline" onClick={onCancel}>
              取消
            </Button>
          </div>
        </div>

        {type === "matching" && matchLog && matchLog.length > 0 && (
          <div className="rounded-2xl border bg-card p-6 shadow-sm">
            <div className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">实时日志</div>
            <div className="space-y-2">
              {matchLog.map((entry, idx) => (
                <div key={idx} className="flex items-start gap-3 text-sm">
                  {entry.status === "matched" ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-500" />
                  ) : entry.status === "unmatched" ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-orange-400" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                  )}
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">{entry.label}</span>
                  <span className="line-clamp-1 text-foreground">{entry.name}</span>
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                    {entry.status === "matched" ? "已匹配" : entry.status === "unmatched" ? "待补充" : "错误"}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
