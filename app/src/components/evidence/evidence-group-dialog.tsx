import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import type { EvidenceGroup } from "@/types/evidence"

interface EvidenceGroupDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  groupNumber: number
  initialValue?: Pick<EvidenceGroup, "id" | "proves">
  onSave: (value: { id?: string; groupNumber: number; proves: string }) => Promise<void> | void
}

export function EvidenceGroupDialog({
  open,
  onOpenChange,
  groupNumber,
  initialValue,
  onSave,
}: EvidenceGroupDialogProps) {
  const [proves, setProves] = useState("")

  useEffect(() => {
    if (!open) {
      return
    }

    setProves(initialValue?.proves ?? "")
  }, [initialValue, open])

  async function handleSave() {
    await onSave({
      id: initialValue?.id,
      groupNumber,
      proves,
    })
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" className="skills-reference-surface gap-0 bg-[#FAF9F5] p-0 text-[var(--skill-foreground)] dark:bg-[var(--skill-card)]">
        <DialogHeader className="border-b border-[var(--skill-border)] px-5 py-4 pr-12">
          <DialogTitle>{initialValue?.id ? `编辑第 ${groupNumber} 组` : `新增第 ${groupNumber} 组`}</DialogTitle>
          <DialogDescription className="text-xs leading-5 text-[var(--skill-muted-foreground)]">组号自动连续分配，不允许跳号。请填写该组整体证明对象。</DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-2 p-5">
          <Label className="text-xs">证明对象</Label>
          <Textarea
            value={proves}
            onChange={(event) => setProves(event.target.value)}
            rows={8}
            className="resize-none rounded-xl border-[var(--skill-border)] bg-white shadow-none dark:bg-[var(--skill-canvas)]"
            placeholder="如：申请人已经达到行政诉讼起诉和立案的标准……"
          />
        </DialogBody>

        <DialogFooter className="mx-0 mb-0 rounded-b-xl border-[var(--skill-border)] bg-[#FAF9F5] px-5 py-3 dark:bg-[var(--skill-card)]">
          <Button type="button" variant="outline" size="sm" className="rounded-full border-[var(--skill-border)] bg-[#FAF9F5] px-4 shadow-none hover:bg-[var(--skill-muted)] dark:bg-[var(--skill-card)]" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" size="sm" className="rounded-full bg-[var(--skill-accent)] px-4 text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]" onClick={() => void handleSave()} disabled={!proves.trim()}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
