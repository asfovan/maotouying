import { Layers3, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { OcrProcessingMode } from "@/stores/evidence-book-store"

interface EvidenceOcrModeDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  totalFiles: number
  incrementalFiles: number
  onSelect: (mode: OcrProcessingMode) => void
}

export function EvidenceOcrModeDialog({
  open,
  onOpenChange,
  totalFiles,
  incrementalFiles,
  onSelect,
}: EvidenceOcrModeDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>选择 OCR 处理方式</DialogTitle>
        </DialogHeader>

        <DialogBody className="grid gap-3 px-0.5 sm:grid-cols-2">
          <Button unstyled
            variant="ghost"
            type="button"
            onClick={() => onSelect("full")}
            className="rounded-xl border bg-card p-4 text-left transition-colors hover:border-primary hover:bg-muted"
          >
            <div className="flex items-center gap-2">
              <Layers3 className="h-4 w-4 text-emphasis" />
              <span className="font-medium text-foreground">全量处理</span>
            </div>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              重新处理 `evidence/` 中全部文件，适合 OCR 配置调整、文本质量不理想或需要整体重跑时使用。
            </p>
            <div className="mt-3 text-xs text-muted-foreground">本次将处理 {totalFiles} 个文件</div>
          </Button>

          <Button unstyled
            variant="ghost"
            type="button"
            onClick={() => onSelect("incremental")}
            disabled={incrementalFiles === 0}
            className="rounded-xl border bg-card p-4 text-left transition-colors hover:border-primary hover:bg-muted disabled:cursor-not-allowed disabled:border-border disabled:bg-muted/20 disabled:opacity-60"
          >
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-emphasis" />
              <span className="font-medium text-foreground">增量处理</span>
            </div>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              只处理还没有 OCR 文本的新文件或补充文件，不覆盖已有结果，适合日常继续补料。
            </p>
            <div className="mt-3 text-xs text-muted-foreground">
              {incrementalFiles > 0
                ? `当前有 ${incrementalFiles} 个待处理文件`
                : "当前没有待处理文件，如需重跑请选择全量处理"}
            </div>
          </Button>
        </DialogBody>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
