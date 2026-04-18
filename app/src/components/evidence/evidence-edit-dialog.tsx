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
import { EVIDENCE_TYPES, type Evidence } from "@/types/evidence"
import type { EvidenceDraft } from "@/lib/evidence-store"

interface EvidenceEditDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialValue?: Partial<Evidence>
  onSave: (value: EvidenceDraft) => Promise<void> | void
}

export function EvidenceEditDialog({
  open,
  onOpenChange,
  initialValue,
  onSave,
}: EvidenceEditDialogProps) {
  const [form, setForm] = useState<EvidenceDraft>({
    name: "",
    type: "书证",
    path: "",
    proves: "",
    source: "",
    notes: "",
  })

  useEffect(() => {
    if (!open) {
      return
    }

    setForm({
      name: initialValue?.name ?? "",
      type: initialValue?.type ?? "书证",
      path: initialValue?.path ?? "",
      proves: initialValue?.proves ?? "",
      source: initialValue?.source ?? "",
      notes: initialValue?.notes ?? "",
      skillOrigin: initialValue?.skillOrigin,
    })
  }, [initialValue, open])

  async function handleSave() {
    await onSave(form)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{initialValue?.id ? "编辑证据" : "新增证据"}</DialogTitle>
          <DialogDescription>案件证据采用结构化 JSON 存储，路径请填写相对案件根目录的材料路径。</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label>证据名称</Label>
            <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
          </div>
          <div className="space-y-2">
            <Label>证据类型</Label>
            <select
              value={form.type}
              onChange={(event) => setForm({ ...form, type: event.target.value as EvidenceDraft["type"] })}
              className="flex h-8 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none"
            >
              {EVIDENCE_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label>文件路径</Label>
            <Input value={form.path} onChange={(event) => setForm({ ...form, path: event.target.value })} />
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label>证明内容</Label>
            <textarea
              value={form.proves}
              onChange={(event) => setForm({ ...form, proves: event.target.value })}
              rows={4}
              className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none"
            />
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label>来源/出处</Label>
            <Input value={form.source} onChange={(event) => setForm({ ...form, source: event.target.value })} />
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label>备注</Label>
            <textarea
              value={form.notes}
              onChange={(event) => setForm({ ...form, notes: event.target.value })}
              rows={3}
              className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none"
            />
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" onClick={() => void handleSave()} disabled={!form.name.trim() || !form.path.trim()}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
