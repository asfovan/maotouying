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
      <DialogContent size="md" className="skills-reference-surface gap-0 bg-[var(--skill-card)] p-0 text-[var(--skill-foreground)]">
        <DialogHeader className="border-b border-[var(--skill-border)] px-5 py-4 pr-12">
          <DialogTitle>编辑证据册元信息</DialogTitle>
          <DialogDescription className="text-xs leading-5 text-[var(--skill-muted-foreground)]">填写证据册页眉所需的基础信息，后续可随时修改。</DialogDescription>
        </DialogHeader>

        <DialogBody className="grid gap-4 p-5">
          <div className="space-y-2">
            <Label className="text-xs">页眉（左）</Label>
            <Input
              value={form.headerLeft}
              onChange={(event) => setForm((current) => ({ ...current, headerLeft: event.target.value }))}
              placeholder="请输入页眉左侧内容"
              className="h-9 rounded-xl border-[var(--skill-border)] bg-[var(--skill-canvas)] shadow-none"
            />
          </div>
          <div className="space-y-2">
            <Label className="text-xs">页眉（右）</Label>
            <Input
              value={form.headerRight}
              onChange={(event) => setForm((current) => ({ ...current, headerRight: event.target.value }))}
              placeholder="请输入页眉右侧内容"
              className="h-9 rounded-xl border-[var(--skill-border)] bg-[var(--skill-canvas)] shadow-none"
            />
          </div>
        </DialogBody>

        <DialogFooter className="mx-0 mb-0 rounded-b-xl border-[var(--skill-border)] bg-[var(--skill-muted)] px-5 py-3">
          <Button type="button" variant="outline" size="sm" className="rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] px-4 shadow-none" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" size="sm" className="rounded-full bg-[var(--skill-accent)] px-4 text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]" onClick={() => void handleSave()}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
