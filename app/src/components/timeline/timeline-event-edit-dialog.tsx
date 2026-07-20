import { useEffect, useState } from "react"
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import type { DateConfidence, TimelineEvent } from "@/types/timeline"

interface TimelineEventEditDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialValue?: Partial<TimelineEvent>
  onSave: (value: Omit<TimelineEvent, "id" | "createdAt" | "updatedAt">) => void
}

interface DraftState {
  date: string
  dateConfidence: DateConfidence
  event: string
  refsText: string
  parties: string
  notes: string
}

function toDraft(initial?: Partial<TimelineEvent>): DraftState {
  return {
    date: initial?.date ?? "",
    dateConfidence: initial?.dateConfidence ?? "exact",
    event: initial?.event ?? "",
    refsText: (initial?.refs ?? []).join(", "),
    parties: (initial?.parties ?? []).join(", "),
    notes: initial?.notes ?? "",
  }
}

export function TimelineEventEditDialog({
  open,
  onOpenChange,
  initialValue,
  onSave,
}: TimelineEventEditDialogProps) {
  const [draft, setDraft] = useState<DraftState>(() => toDraft(initialValue))

  useEffect(() => {
    if (open) {
      setDraft(toDraft(initialValue))
    }
  }, [open, initialValue])

  function update(patch: Partial<DraftState>) {
    setDraft((current) => ({ ...current, ...patch }))
  }

  function handleSave() {
    const refs = draft.refsText
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
    const parties = draft.parties
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)

    onSave({
      date: draft.date.trim() || "unknown",
      dateConfidence: draft.dateConfidence,
      event: draft.event.trim(),
      refs,
      parties,
      notes: draft.notes.trim() || undefined,
      skillOrigin: initialValue?.skillOrigin,
    })
    onOpenChange(false)
  }

  const canSave = draft.event.trim().length > 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{initialValue?.id ? "编辑事件" : "新增事件"}</DialogTitle>
        </DialogHeader>

        <DialogBody className="space-y-4 px-0.5">
          <div className="grid grid-cols-[1fr_auto] items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="tl-date">日期</Label>
              <Input
                id="tl-date"
                value={draft.date}
                onChange={(event) => update({ date: event.target.value })}
                placeholder="YYYY-MM-DD / YYYY-MM / YYYY / unknown"
              />
            </div>
            <div className="space-y-1.5">
              <Label>可信度</Label>
              <Select
                value={draft.dateConfidence}
                onValueChange={(value) => update({ dateConfidence: value as DateConfidence })}
              >
                <SelectTrigger className="w-24">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="exact">精确</SelectItem>
                  <SelectItem value="approx">大约</SelectItem>
                  <SelectItem value="unknown">不明</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tl-event">事件描述</Label>
            <Textarea
              id="tl-event"
              value={draft.event}
              onChange={(event) => update({ event: event.target.value })}
              rows={4}
              placeholder="请输入事件内容…"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tl-refs">来源文件（相对路径，逗号分隔）</Label>
            <Input
              id="tl-refs"
              value={draft.refsText}
              onChange={(event) => update({ refsText: event.target.value })}
              placeholder="合同/借款合同.pdf, 证据/发票.pdf"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tl-parties">相关当事人（逗号分隔，可选）</Label>
            <Input
              id="tl-parties"
              value={draft.parties}
              onChange={(event) => update({ parties: event.target.value })}
              placeholder="甲方, 乙方"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tl-notes">备注（可选）</Label>
            <Textarea
              id="tl-notes"
              value={draft.notes}
              onChange={(event) => update({ notes: event.target.value })}
              rows={2}
            />
          </div>
        </DialogBody>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" onClick={handleSave} disabled={!canSave}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
