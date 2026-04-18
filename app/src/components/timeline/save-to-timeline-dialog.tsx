import { useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { parseTimelineFromMarkdown } from "@/lib/timeline-from-markdown"
import { addTimelineEvents, readTimeline, type TimelineDraft } from "@/lib/timeline-store"
import { showToast } from "@/stores/toast-store"

interface SaveToTimelineDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  casePath: string
  markdown: string
  onSaved?: () => void
}

export function SaveToTimelineDialog({
  open,
  onOpenChange,
  casePath,
  markdown,
  onSaved,
}: SaveToTimelineDialogProps) {
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const [duplicateKeys, setDuplicateKeys] = useState<string[]>([])
  const { events, warnings } = useMemo(() => parseTimelineFromMarkdown(markdown), [markdown])

  useEffect(() => {
    if (!open) {
      return
    }

    setSelectedKeys(events.map((item, index) => `${item.date ?? ""}-${item.event ?? ""}-${index}`))
    void readTimeline(casePath).then((items) => {
      setDuplicateKeys(items.map((item) => `${item.date}-${item.event}`))
    })
  }, [casePath, events, open])

  async function handleSave() {
    const candidates = events.filter((item, index) => {
      const key = `${item.date ?? ""}-${item.event ?? ""}-${index}`
      return selectedKeys.includes(key)
    }) as TimelineDraft[]
    await addTimelineEvents(casePath, candidates)
    showToast(`已写入时间线：${candidates.length} 条`, "success")
    onSaved?.()
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>保存到时间线</DialogTitle>
          <DialogDescription>默认全部作为新增写入，疑似重复事件会标记提醒，由律师自行勾选取舍。</DialogDescription>
        </DialogHeader>

        {warnings.length > 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {warnings.map((warning) => (
              <p key={warning}>{warning}</p>
            ))}
          </div>
        )}

        <div className="max-h-[50vh] space-y-2 overflow-y-auto pr-1">
          {events.map((item, index) => {
            const key = `${item.date ?? ""}-${item.event ?? ""}-${index}`
            const duplicate = duplicateKeys.includes(`${item.date ?? ""}-${item.event ?? ""}`)

            return (
              <label key={key} className="flex items-start gap-3 rounded-lg border p-3 text-sm">
                <input
                  type="checkbox"
                  checked={selectedKeys.includes(key)}
                  onChange={(event) => {
                    setSelectedKeys((current) =>
                      event.target.checked
                        ? [...current, key]
                        : current.filter((value) => value !== key),
                    )
                  }}
                  className="mt-1"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-3">
                    <div className="font-medium">{item.event || `未命名事件 ${index + 1}`}</div>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${duplicate ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"}`}>
                      {duplicate ? "疑似重复" : "将新增"}
                    </span>
                  </div>
                  <div className="text-muted-foreground">{item.date || "日期不明"} / {item.dateConfidence}</div>
                  <div className="text-muted-foreground">{(item.refs ?? []).join("，") || "未关联材料"}</div>
                </div>
              </label>
            )
          })}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" onClick={() => void handleSave()} disabled={selectedKeys.length === 0}>
            确认写入
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
