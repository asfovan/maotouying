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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { EvidenceBook } from "@/types/evidence"

interface EvidenceMetaDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialValue?: Pick<EvidenceBook, "petitioner" | "caseNumber" | "submissionDate">
  onSave: (
    value: Pick<EvidenceBook, "petitioner" | "caseNumber" | "submissionDate">,
  ) => Promise<void> | void
}

export function EvidenceMetaDialog({
  open,
  onOpenChange,
  initialValue,
  onSave,
}: EvidenceMetaDialogProps) {
  const [form, setForm] = useState({
    petitioner: "",
    caseNumber: "",
    submissionDate: "",
  })

  useEffect(() => {
    if (!open) {
      return
    }

    setForm({
      petitioner: initialValue?.petitioner ?? "",
      caseNumber: initialValue?.caseNumber ?? "",
      submissionDate: initialValue?.submissionDate ?? "",
    })
  }, [initialValue, open])

  async function handleSave() {
    await onSave(form)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>编辑证据册元信息</DialogTitle>
          <DialogDescription>填写证据册页眉所需的基础信息，后续可随时修改。</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="space-y-2">
            <Label>再审申请人</Label>
            <Input
              value={form.petitioner}
              onChange={(event) => setForm((current) => ({ ...current, petitioner: event.target.value }))}
              placeholder="请输入再审申请人"
            />
          </div>
          <div className="space-y-2">
            <Label>案号</Label>
            <Input
              value={form.caseNumber}
              onChange={(event) => setForm((current) => ({ ...current, caseNumber: event.target.value }))}
              placeholder="请输入案号"
            />
          </div>
          <div className="space-y-2">
            <Label>提交日期</Label>
            <Input
              value={form.submissionDate}
              onChange={(event) => setForm((current) => ({ ...current, submissionDate: event.target.value }))}
              placeholder="请输入提交日期"
            />
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" onClick={() => void handleSave()}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
