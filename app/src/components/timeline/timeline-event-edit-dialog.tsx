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
    refsText: (initial?.manualRefs ?? initial?.refs ?? []).join(", "),
    parties: (initial?.parties ?? []).join(", "),
    notes: initial?.notes ?? "",
  }
}

function splitList(value: string) {
  return value
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter(Boolean)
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
    const manualRefs = splitList(draft.refsText)
    onSave({
      date: draft.date.trim() || "unknown",
      dateConfidence: draft.dateConfidence,
      event: draft.event.trim(),
      refs: manualRefs,
      manualRefs,
      generatedSources: initialValue?.generatedSources ?? [],
      parties: splitList(draft.parties),
      notes: draft.notes.trim() || undefined,
      skillOrigin: initialValue?.skillOrigin,
    })
    onOpenChange(false)
  }

  const canSave = draft.event.trim().length > 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="md"
        className="skills-reference-surface gap-3 bg-[#FAF9F5] text-[var(--skill-foreground)]"
      >
        <DialogHeader className="gap-1">
          <DialogTitle>{initialValue?.id ? "编辑事件" : "新增事件"}</DialogTitle>
          <DialogDescription className="text-xs text-[var(--skill-muted-foreground)]">
            日期不完整时可填写年份或年月；无法确认时填写 unknown。
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-3 px-0.5">
          <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_120px]">
            <div className="space-y-1.5">
              <Label htmlFor="tl-date">日期</Label>
              <Input
                id="tl-date"
                className="bg-white dark:bg-[var(--skill-card)]"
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
                <SelectTrigger className="w-full bg-white dark:bg-[var(--skill-card)]">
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
              className="min-h-24 bg-white dark:bg-[var(--skill-card)]"
              value={draft.event}
              onChange={(event) => update({ event: event.target.value })}
              rows={3}
              placeholder="请输入事件内容…"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tl-refs">来源文件</Label>
            <Input
              id="tl-refs"
              className="bg-white dark:bg-[var(--skill-card)]"
              value={draft.refsText}
              onChange={(event) => update({ refsText: event.target.value })}
              placeholder="相对路径，多个文件用逗号分隔"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tl-parties">相关当事人</Label>
            <Input
              id="tl-parties"
              className="bg-white dark:bg-[var(--skill-card)]"
              value={draft.parties}
              onChange={(event) => update({ parties: event.target.value })}
              placeholder="可选，多个当事人用逗号分隔"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tl-notes">备注（可选）</Label>
            <Textarea
              id="tl-notes"
              className="min-h-16 bg-white dark:bg-[var(--skill-card)]"
              value={draft.notes}
              onChange={(event) => update({ notes: event.target.value })}
              rows={2}
            />
          </div>
        </DialogBody>

        <DialogFooter className="border-[var(--skill-border)] bg-[#F2EEE6] dark:bg-[var(--skill-muted)]">
          <Button
            type="button"
            variant="outline"
            className="rounded-full border-[var(--skill-border)] bg-white px-4 shadow-none dark:bg-[var(--skill-card)]"
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button
            type="button"
            className="rounded-full bg-[var(--skill-accent)] px-4 text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
            onClick={handleSave}
            disabled={!canSave}
          >
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
