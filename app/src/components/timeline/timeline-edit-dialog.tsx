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
import type { TimelineDraft } from "@/lib/timeline-store"
import type { TimelineEvent } from "@/types/timeline"

interface TimelineEditDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialValue?: Partial<TimelineEvent>
  onSave: (value: TimelineDraft) => Promise<void> | void
}

export function TimelineEditDialog({
  open,
  onOpenChange,
  initialValue,
  onSave,
}: TimelineEditDialogProps) {
  const [form, setForm] = useState<TimelineDraft>({
    date: "",
    dateConfidence: "exact",
    event: "",
    parties: [],
    refs: [],
    notes: "",
  })

  useEffect(() => {
    if (!open) {
      return
    }

    setForm({
      date: initialValue?.date ?? "",
      dateConfidence: initialValue?.dateConfidence ?? "exact",
      event: initialValue?.event ?? "",
      parties: initialValue?.parties ?? [],
      refs: initialValue?.refs ?? [],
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
          <DialogTitle>{initialValue?.id ? "编辑事件" : "新增事件"}</DialogTitle>
          <DialogDescription>日期可填 `YYYY-MM-DD`、`YYYY-MM`、`YYYY`，无法确定时可留空并选择“unknown”。</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label>日期</Label>
            <Input value={form.date ?? ""} onChange={(event) => setForm({ ...form, date: event.target.value })} />
          </div>
          <div className="space-y-2">
            <Label>日期精度</Label>
            <select
              value={form.dateConfidence}
              onChange={(event) => setForm({ ...form, dateConfidence: event.target.value as TimelineDraft["dateConfidence"] })}
              className="flex h-8 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none"
            >
              <option value="exact">exact</option>
              <option value="approx">approx</option>
              <option value="unknown">unknown</option>
            </select>
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label>事件</Label>
            <textarea
              value={form.event}
              onChange={(event) => setForm({ ...form, event: event.target.value })}
              rows={3}
              className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none"
            />
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label>涉事当事人</Label>
            <Input
              value={(form.parties ?? []).join("、")}
              onChange={(event) => setForm({ ...form, parties: event.target.value.split(/[、,，；;]/).map((item) => item.trim()).filter(Boolean) })}
            />
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label>关联材料</Label>
            <textarea
              value={(form.refs ?? []).join("\n")}
              onChange={(event) => setForm({ ...form, refs: event.target.value.split(/\n+/).map((item) => item.trim()).filter(Boolean) })}
              rows={3}
              className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none"
            />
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
          <Button type="button" onClick={() => void handleSave()} disabled={!form.event.trim()}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
