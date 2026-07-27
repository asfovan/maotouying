import { useEffect, useId, useState } from "react"
import { resolveManualPageNumbersInput } from "@/lib/evidence-page-numbers"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import type { EvidenceTableEntry } from "@/types/evidence"

export type EvidenceEntryEditMode = "content" | "pageNumbers"

export type EvidenceEntryEditPatch =
  | { content: string }
  | { manualPageNumbers: string | undefined }

interface EvidenceEntryEditDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  entry: EvidenceTableEntry | null
  mode: EvidenceEntryEditMode
  onSave: (patch: EvidenceEntryEditPatch) => Promise<void>
}

export function EvidenceEntryEditDialog({
  open,
  onOpenChange,
  entry,
  mode,
  onSave,
}: EvidenceEntryEditDialogProps) {
  const fieldIdPrefix = useId()
  const [content, setContent] = useState("")
  const [manualPageNumbers, setManualPageNumbers] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (entry) {
      setContent(entry.content)
      setManualPageNumbers(entry.manualPageNumbers ?? "")
    }
  }, [entry?.id, entry?.manualPageNumbers, mode])

  async function handleSave() {
    if (!entry) {
      return
    }

    setSaving(true)
    try {
      await onSave(
        mode === "content"
          ? { content }
          : {
              manualPageNumbers: resolveManualPageNumbersInput(
                manualPageNumbers,
                entry.pageNumbers,
              ),
            },
      )
      onOpenChange(false)
    } finally {
      setSaving(false)
    }
  }

  async function handleRestoreAutomatic() {
    if (!entry) {
      return
    }

    setSaving(true)
    try {
      await onSave({ manualPageNumbers: undefined })
      onOpenChange(false)
    } finally {
      setSaving(false)
    }
  }

  const isPageNumbersMode = mode === "pageNumbers"
  const automaticPageNumbers = entry?.pageNumbers?.trim()

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" className="skills-reference-surface gap-0 bg-[var(--skill-card)] p-0 text-[var(--skill-foreground)]">
        <DialogHeader className="border-b border-[var(--skill-border)] px-5 py-4 pr-12">
          <DialogTitle>{isPageNumbersMode ? "调整装册页码" : "编辑内容及证明对象"}</DialogTitle>
        </DialogHeader>

        <DialogBody className="grid gap-4 p-5">
          {isPageNumbersMode ? (
            <>
              <div className="rounded-[14px] bg-[#F2EEE6] px-3.5 py-3 dark:bg-[var(--skill-muted)]">
                <p className="text-[10px] text-[var(--skill-muted-foreground)]">自动页码</p>
                <p className="mt-1 text-sm font-semibold tabular-nums">
                  {automaticPageNumbers || "尚未生成"}
                </p>
                <p className="mt-1 text-[11px] leading-5 text-[var(--skill-muted-foreground)]">
                  系统会在生成目录或装册时，按当前装册顺序自动计算。
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${fieldIdPrefix}-page-numbers`} className="text-xs">手工覆盖（可选）</Label>
                <Input
                  id={`${fieldIdPrefix}-page-numbers`}
                  value={manualPageNumbers}
                  onChange={(e) => setManualPageNumbers(e.target.value)}
                  placeholder="如 16 或 16-27"
                  className="h-9 rounded-xl border-[var(--skill-border)] bg-[var(--skill-canvas)] shadow-none"
                />
                <p className="text-[11px] leading-5 text-[var(--skill-muted-foreground)]">
                  仅在自动结果需要修正时填写；留空即使用自动页码。
                </p>
              </div>
            </>
          ) : (
            <div className="space-y-2">
              <Label htmlFor={`${fieldIdPrefix}-content`} className="text-xs">内容及证明对象</Label>
              <Textarea
                id={`${fieldIdPrefix}-content`}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                rows={7}
                className="resize-none rounded-xl border-[var(--skill-border)] bg-[var(--skill-canvas)] shadow-none"
                placeholder="证据主要内容及证明对象"
              />
            </div>
          )}
        </DialogBody>

        <DialogFooter className="mx-0 mb-0 rounded-b-xl border-[var(--skill-border)] bg-[var(--skill-muted)] px-5 py-3">
          <Button type="button" variant="outline" size="sm" className="rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] px-4 shadow-none" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          {isPageNumbersMode && entry?.manualPageNumbers ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] px-4 shadow-none"
              onClick={() => void handleRestoreAutomatic()}
              disabled={saving}
            >
              恢复自动页码
            </Button>
          ) : null}
          <Button type="button" size="sm" className="rounded-full bg-[var(--skill-accent)] px-4 text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]" onClick={() => void handleSave()} disabled={saving}>
            {saving ? "保存中..." : "保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
