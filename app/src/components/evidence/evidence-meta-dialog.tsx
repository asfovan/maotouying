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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { EvidenceBook } from "@/types/evidence"

interface EvidenceMetaDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialValue?: Pick<EvidenceBook, "headerLeft" | "headerRight">
  onSave: (
    value: Pick<EvidenceBook, "headerLeft" | "headerRight">,
  ) => Promise<void> | void
}

export function EvidenceMetaDialog({
  open,
  onOpenChange,
  initialValue,
  onSave,
}: EvidenceMetaDialogProps) {
  const [form, setForm] = useState({
    headerLeft: "",
    headerRight: "",
  })

  useEffect(() => {
    if (!open) {
      return
    }

    setForm({
      headerLeft: initialValue?.headerLeft ?? "",
      headerRight: initialValue?.headerRight ?? "",
    })
  }, [initialValue, open])

  async function handleSave() {
    await onSave(form)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>编辑证据册元信息</DialogTitle>
          <DialogDescription>填写证据册页眉所需的基础信息，后续可随时修改。</DialogDescription>
        </DialogHeader>

        <DialogBody className="grid gap-4 px-0.5">
          <div className="space-y-2">
            <Label>页眉（左）</Label>
            <Input
              value={form.headerLeft}
              onChange={(event) => setForm((current) => ({ ...current, headerLeft: event.target.value }))}
              placeholder="请输入页眉左侧内容"
            />
          </div>
          <div className="space-y-2">
            <Label>页眉（右）</Label>
            <Input
              value={form.headerRight}
              onChange={(event) => setForm((current) => ({ ...current, headerRight: event.target.value }))}
              placeholder="请输入页眉右侧内容"
            />
          </div>
        </DialogBody>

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
