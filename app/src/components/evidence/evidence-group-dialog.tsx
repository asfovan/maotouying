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
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{initialValue?.id ? `编辑第 ${groupNumber} 组` : `新增第 ${groupNumber} 组`}</DialogTitle>
          <DialogDescription>组号自动连续分配，不允许跳号。请填写该组整体证明对象。</DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Label>证明对象</Label>
          <textarea
            value={proves}
            onChange={(event) => setProves(event.target.value)}
            rows={8}
            className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none"
            placeholder="如：申请人已经达到行政诉讼起诉和立案的标准……"
          />
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" onClick={() => void handleSave()} disabled={!proves.trim()}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
