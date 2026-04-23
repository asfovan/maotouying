import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"

interface EvidenceBookProgressProps {
  type: "ocr" | "matching"
  done: number
  total: number
  current: string
  onCancel: () => void
}

export function EvidenceBookProgress({
  type,
  done,
  total,
  current,
  onCancel,
}: EvidenceBookProgressProps) {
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
            <span className="font-medium text-foreground">{percent}%</span>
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
      </div>
    </div>
  )
}
