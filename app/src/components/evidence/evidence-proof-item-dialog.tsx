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
import type { ProofItem } from "@/types/evidence"

interface EvidenceProofItemDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  groupNumber: number
  sequence: number
  initialValue?: Pick<ProofItem, "id" | "content">
  onSave: (value: { id?: string; sequence: number; content: string }) => Promise<void> | void
}

export function EvidenceProofItemDialog({
  open,
  onOpenChange,
  groupNumber,
  sequence,
  initialValue,
  onSave,
}: EvidenceProofItemDialogProps) {
  const [content, setContent] = useState("")

  useEffect(() => {
    if (!open) {
      return
    }

    setContent(initialValue?.content ?? "")
  }, [initialValue, open])

  async function handleSave() {
    await onSave({
      id: initialValue?.id,
      sequence,
      content,
    })
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" className="skills-reference-surface gap-0 bg-[var(--skill-card)] p-0 text-[var(--skill-foreground)]">
        <DialogHeader className="border-b border-[var(--skill-border)] px-5 py-4 pr-12">
          <DialogTitle>
            {initialValue?.id ? `编辑 ${groupNumber}.${sequence} 证明条目` : `新增 ${groupNumber}.${sequence} 证明条目`}
          </DialogTitle>
          <DialogDescription className="text-xs leading-5 text-[var(--skill-muted-foreground)]">证明条目序号自动连续分配，建议每条只表达一个清晰的待证明事实。</DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-2 p-5">
          <Label className="text-xs">条目内容</Label>
          <Textarea
            value={content}
            onChange={(event) => setContent(event.target.value)}
            rows={6}
            className="resize-none rounded-xl border-[var(--skill-border)] bg-[var(--skill-canvas)] shadow-none"
            placeholder="如：申请人与原审第三人就十三套房产签订商品房买卖合同……"
          />
        </DialogBody>

        <DialogFooter className="mx-0 mb-0 rounded-b-xl border-[var(--skill-border)] bg-[var(--skill-muted)] px-5 py-3">
          <Button type="button" variant="outline" size="sm" className="rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] px-4 shadow-none" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" size="sm" className="rounded-full bg-[var(--skill-accent)] px-4 text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]" onClick={() => void handleSave()} disabled={!content.trim()}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
