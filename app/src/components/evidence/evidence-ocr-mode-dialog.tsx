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
      <DialogContent size="lg" className="skills-reference-surface gap-0 bg-[#FAF9F5] p-0 text-[var(--skill-foreground)] dark:bg-[var(--skill-card)]">
        <DialogHeader className="border-b border-[var(--skill-border)] px-5 py-4 pr-12">
          <DialogTitle>选择 OCR 处理方式</DialogTitle>
        </DialogHeader>

        <DialogBody className="grid gap-3 p-5 sm:grid-cols-2">
          <Button unstyled
            variant="ghost"
            type="button"
            onClick={() => onSelect("full")}
            className="rounded-[18px] border border-[var(--skill-border)] bg-[#FAF9F5] p-4 text-left transition-[border-color,background-color,color,box-shadow] hover:border-[var(--skill-border-strong)] hover:bg-[#EBEAE4] hover:text-[var(--skill-foreground)] hover:shadow-[0_8px_24px_rgb(31_38_33_/_6%)] dark:bg-[var(--skill-muted)] dark:hover:bg-[var(--skill-muted-hover)]"
          >
            <div className="flex items-center gap-2">
              <span className="flex size-8 items-center justify-center rounded-xl bg-[#FAF9F5] text-[var(--skill-icon)] dark:bg-[var(--skill-icon-surface)]"><Layers3 className="size-4" aria-hidden="true" /></span>
              <span className="font-medium">全量处理</span>
            </div>
            <p className="mt-3 text-xs leading-5 text-[var(--skill-muted-foreground)]">
              重新处理 `evidence/` 中全部文件，适合 OCR 配置调整、文本质量不理想或需要整体重跑时使用。
            </p>
            <div className="mt-3 text-[11px] text-[var(--skill-muted-foreground)]">本次将处理 {totalFiles} 个文件</div>
          </Button>

          <Button unstyled
            variant="ghost"
            type="button"
            onClick={() => onSelect("incremental")}
            disabled={incrementalFiles === 0}
            className="rounded-[18px] border border-[var(--skill-border)] bg-[#FAF9F5] p-4 text-left transition-[border-color,background-color,color,box-shadow] hover:border-[var(--skill-border-strong)] hover:bg-[#EBEAE4] hover:text-[var(--skill-foreground)] hover:shadow-[0_8px_24px_rgb(31_38_33_/_6%)] disabled:cursor-not-allowed disabled:bg-[#FAF9F5] disabled:opacity-60 dark:bg-[var(--skill-muted)] dark:hover:bg-[var(--skill-muted-hover)] dark:disabled:bg-[var(--skill-muted)]"
          >
            <div className="flex items-center gap-2">
              <span className="flex size-8 items-center justify-center rounded-xl bg-[#FAF9F5] text-[var(--skill-icon)] dark:bg-[var(--skill-icon-surface)]"><Sparkles className="size-4" aria-hidden="true" /></span>
              <span className="font-medium">增量处理</span>
            </div>
            <p className="mt-3 text-xs leading-5 text-[var(--skill-muted-foreground)]">
              只处理还没有 OCR 文本的新文件或补充文件，不覆盖已有结果，适合日常继续补料。
            </p>
            <div className="mt-3 text-[11px] text-[var(--skill-muted-foreground)]">
              {incrementalFiles > 0
                ? `当前有 ${incrementalFiles} 个待处理文件`
                : "当前没有待处理文件，如需重跑请选择全量处理"}
            </div>
          </Button>
        </DialogBody>

        <DialogFooter className="mx-0 mb-0 rounded-b-xl border-[var(--skill-border)] bg-[#FAF9F5] px-5 py-3 dark:bg-[var(--skill-muted)]">
          <Button type="button" variant="outline" size="sm" className="rounded-full border-[var(--skill-border)] bg-[#FAF9F5] px-4 shadow-none hover:bg-[#EBEAE4] hover:text-[var(--skill-foreground)] dark:bg-[var(--skill-card)] dark:hover:bg-[var(--skill-muted-hover)]" onClick={() => onOpenChange(false)}>
            取消
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
