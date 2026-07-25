import { useEffect, useState } from "react"
import { CheckCircle2, FileSearch, Loader2, ScanSearch, X, XCircle } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { ScrollArea } from "@/components/ui/scroll-area"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import type { MatchLogEntry } from "@/stores/evidence-book-store"

interface EvidenceBookProgressProps {
  type: "ocr" | "matching"
  done: number
  total: number
  current: string
  detail?: string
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
  detail,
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

  const isOcr = type === "ocr"
  const title = isOcr ? "OCR 预处理" : "生成证据表"
  const subtitle = isOcr ? "逐个读取 evidence/ 中的证据文件并建立文本缓存。" : "按证明条目逐条匹配，并保留需要人工补充的占位行。"
  const currentLabel = isOcr ? "当前文件" : "当前条目"
  const percent = total > 0 ? Math.round((done / total) * 100) : 0
  const Icon = isOcr ? ScanSearch : FileSearch

  return (
    <ScrollArea
      fadeEdges
      className="skills-reference-surface h-full min-h-0 bg-[var(--skill-canvas)] text-[var(--skill-foreground)] [--scroll-fade-color:var(--skill-canvas)]"
    >
      <div className="mx-auto flex w-full max-w-[960px] flex-col gap-4 px-4 py-4 sm:px-6 lg:px-8">
        <header className="flex min-w-0 flex-col gap-3 border-b border-[var(--skill-border)] pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--skill-icon-surface)] text-[var(--skill-icon)]">
              <Icon className="size-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
                <Badge variant="warning" size="xs">处理中</Badge>
              </div>
              <p className="mt-0.5 text-xs text-[var(--skill-muted-foreground)]">{subtitle}</p>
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
            取消任务
          </Button>
        </header>

        <section className="rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] p-4 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] sm:p-5">
          <div className="flex min-w-0 items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold tracking-[0.16em] text-[var(--skill-accent)]">
                {isOcr ? "PROCESSING FILES" : "MATCHING ITEMS"}
              </p>
              <h2 className="mt-1 text-sm font-semibold">
                {isOcr ? detail || "正在读取证据文件" : currentLabel}
              </h2>
              <TruncatedTextTooltip
                text={current || "准备中…"}
                className="mt-1 block max-w-3xl text-xs text-[var(--skill-muted-foreground)]"
                tooltipClassName="max-w-xl"
                align="start"
              />
            </div>
            <Loader2 className="mt-1 size-5 shrink-0 animate-spin text-[var(--skill-accent)]" aria-hidden="true" />
          </div>
          <Progress
            value={percent}
            className="mt-4 h-2 bg-[var(--skill-muted)] [&_[data-slot=progress-indicator]]:bg-[var(--skill-accent)]"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--skill-muted-foreground)]">
            <span>{done} / {total || "—"} 已处理</span>
            <span className="flex items-center gap-3 tabular-nums">
              {startTime ? <span>已耗时 {formatElapsed(elapsed)}</span> : null}
              <span>{percent}%</span>
            </span>
          </div>
        </section>

        {type === "matching" && matchLog && matchLog.length > 0 ? (
          <section className="overflow-hidden rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] shadow-[0_1px_2px_rgb(31_38_33_/_3%)]">
            <div className="flex items-center justify-between border-b border-[var(--skill-border)] px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold">实时日志</h2>
                <p className="mt-0.5 text-[11px] text-[var(--skill-muted-foreground)]">最近完成的证明条目会显示在这里。</p>
              </div>
              <Badge variant="muted" size="xs">{matchLog.length} 条</Badge>
            </div>
            <div className="max-h-[320px] space-y-1 overflow-y-auto p-2">
              {matchLog.map((entry, index) => {
                const isError = entry.status !== "matched" && entry.status !== "unmatched"
                return (
                  <div
                    key={`${entry.label}-${index}`}
                    className="flex min-w-0 items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs hover:bg-[var(--skill-muted)]"
                  >
                    {isError ? (
                      <XCircle className="size-3.5 shrink-0 text-destructive" aria-hidden="true" />
                    ) : (
                      <CheckCircle2
                        className={entry.status === "matched" ? "size-3.5 shrink-0 text-emerald-600" : "size-3.5 shrink-0 text-amber-600"}
                        aria-hidden="true"
                      />
                    )}
                    <span className="shrink-0 font-mono text-[11px] text-[var(--skill-muted-foreground)]">{entry.label}</span>
                    <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                    <span className="shrink-0 text-[10px] text-[var(--skill-muted-foreground)]">
                      {entry.status === "matched" ? "已匹配" : entry.status === "unmatched" ? "待补充" : "失败"}
                    </span>
                  </div>
                )
              })}
            </div>
          </section>
        ) : (
          <p className="px-1 text-[11px] leading-5 text-[var(--skill-muted-foreground)]">
            任务在本地持续执行；取消后已完成的 OCR 缓存或匹配结果不会回滚。
          </p>
        )}
      </div>
    </ScrollArea>
  )
}
