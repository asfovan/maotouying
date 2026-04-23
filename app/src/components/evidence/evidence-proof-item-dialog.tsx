import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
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
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {initialValue?.id ? `编辑 ${groupNumber}.${sequence} 证明条目` : `新增 ${groupNumber}.${sequence} 证明条目`}
          </DialogTitle>
          <DialogDescription>证明条目序号自动连续分配，建议每条只表达一个清晰的待证明事实。</DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Label>条目内容</Label>
          <textarea
            value={content}
            onChange={(event) => setContent(event.target.value)}
            rows={6}
            className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none"
            placeholder="如：申请人与原审第三人就十三套房产签订商品房买卖合同……"
          />
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" onClick={() => void handleSave()} disabled={!content.trim()}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
