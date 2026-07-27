import { useEffect, useId, useState } from "react"
import { CalendarDays, CalendarPlus, FileText, Link2, StickyNote, Users } from "lucide-react"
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
  const fieldIdPrefix = useId()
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
  const isEditing = Boolean(initialValue?.id)
  const fieldClassName = "h-10 rounded-xl border-[var(--skill-border)] bg-[#EEEEEA] px-3 shadow-none dark:bg-[var(--skill-muted)]"
  const selectTriggerClassName = "h-10 w-full rounded-xl border-[var(--skill-border)] bg-[#EEEEEA] px-3 py-0 shadow-none data-[size=default]:h-10 dark:bg-[var(--skill-muted)]"
  const textareaClassName = "rounded-xl border-[var(--skill-border)] bg-[#EEEEEA] shadow-none dark:bg-[var(--skill-muted)]"

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="lg"
        className="skills-reference-surface gap-0 overflow-hidden rounded-[22px] bg-[#FAF9F5] p-0 text-[var(--skill-foreground)] shadow-[0_24px_70px_rgb(37_38_34/18%)] ring-1 ring-[var(--skill-border)]"
      >
        <DialogHeader className="border-b border-[var(--skill-border)] px-5 py-4 pr-14 sm:px-6 sm:py-5">
          <div className="flex items-start gap-3.5">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--skill-icon-surface)] text-[var(--skill-icon)]">
              <CalendarPlus className="size-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-lg leading-6 font-semibold">
                {isEditing ? "编辑时间线事件" : "新增时间线事件"}
              </DialogTitle>
              <DialogDescription className="mt-1.5 max-w-lg text-xs leading-5 text-[var(--skill-muted-foreground)]">
                记录事件事实与发生时间；日期可填写日、月或年份，暂时无法确认时填写 unknown。
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <DialogBody className="space-y-5 px-5 py-5 sm:px-6 sm:py-6">
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <CalendarDays className="size-4 text-[var(--skill-icon)]" aria-hidden="true" />
              <h3 className="text-xs font-semibold">发生时间</h3>
            </div>
            <div className="grid items-stretch gap-3 sm:grid-cols-[minmax(0,1fr)_140px]">
              <div className="grid grid-rows-[1rem_2.5rem] gap-2">
                <Label htmlFor={`${fieldIdPrefix}-date`} className="h-4 text-xs">日期</Label>
                <Input
                  id={`${fieldIdPrefix}-date`}
                  className={fieldClassName}
                  value={draft.date}
                  onChange={(event) => update({ date: event.target.value })}
                  placeholder="YYYY-MM-DD / YYYY-MM / YYYY / unknown"
                />
              </div>
              <div className="grid grid-rows-[1rem_2.5rem] gap-2">
                <Label htmlFor={`${fieldIdPrefix}-date-confidence`} className="h-4 text-xs">日期可信度</Label>
                <Select
                  value={draft.dateConfidence}
                  onValueChange={(value) => update({ dateConfidence: value as DateConfidence })}
                >
                  <SelectTrigger id={`${fieldIdPrefix}-date-confidence`} className={selectTriggerClassName}>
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
          </section>

          <section className="space-y-3 border-t border-dashed border-[var(--skill-border)] pt-5">
            <div className="flex items-center gap-2">
              <FileText className="size-4 text-[var(--skill-icon)]" aria-hidden="true" />
              <h3 className="text-xs font-semibold">事件内容</h3>
              <span className="text-[11px] text-destructive">必填</span>
            </div>
            <Textarea
              id={`${fieldIdPrefix}-event`}
              className={`${textareaClassName} min-h-28 resize-y`}
              value={draft.event}
              onChange={(event) => update({ event: event.target.value })}
              rows={4}
              placeholder="清晰描述发生了什么，以及该事件对案件的意义…"
              autoFocus
              aria-label="事件内容"
            />
          </section>

          <section className="space-y-3 border-t border-dashed border-[var(--skill-border)] pt-5">
            <div className="flex items-center gap-2">
              <Link2 className="size-4 text-[var(--skill-icon)]" aria-hidden="true" />
              <h3 className="text-xs font-semibold">关联信息</h3>
              <span className="text-[11px] text-[var(--skill-muted-foreground)]">选填</span>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor={`${fieldIdPrefix}-refs`} className="text-xs">
                  <Link2 className="size-3.5 text-[var(--skill-muted-foreground)]" aria-hidden="true" />
                  来源文件
                </Label>
                <Input
                  id={`${fieldIdPrefix}-refs`}
                  className={fieldClassName}
                  value={draft.refsText}
                  onChange={(event) => update({ refsText: event.target.value })}
                  placeholder="多个文件用逗号分隔"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor={`${fieldIdPrefix}-parties`} className="text-xs">
                  <Users className="size-3.5 text-[var(--skill-muted-foreground)]" aria-hidden="true" />
                  相关当事人
                </Label>
                <Input
                  id={`${fieldIdPrefix}-parties`}
                  className={fieldClassName}
                  value={draft.parties}
                  onChange={(event) => update({ parties: event.target.value })}
                  placeholder="多个当事人用逗号分隔"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor={`${fieldIdPrefix}-notes`} className="text-xs">
                <StickyNote className="size-3.5 text-[var(--skill-muted-foreground)]" aria-hidden="true" />
                备注
              </Label>
              <Textarea
                id={`${fieldIdPrefix}-notes`}
                className={`${textareaClassName} min-h-20 resize-y`}
                value={draft.notes}
                onChange={(event) => update({ notes: event.target.value })}
                rows={2}
                placeholder="补充判断依据、待核实事项或其他说明…"
              />
            </div>
          </section>
        </DialogBody>

        <DialogFooter className="mx-0 mb-0 rounded-none border-[var(--skill-border)] bg-[#FAF9F5] px-5 py-3.5 sm:px-6 dark:bg-[var(--skill-canvas)]">
          <Button
            type="button"
            variant="outline"
            className="rounded-full border-[var(--skill-border)] bg-transparent px-4 shadow-none hover:bg-[#EEEEEA] dark:hover:bg-[var(--skill-muted)]"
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
            {isEditing ? "保存修改" : "添加事件"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
