import { useEffect, useMemo, useState } from "react"
import { Pencil, Plus, RefreshCw, Trash2 } from "lucide-react"
import { saveAssistantContent } from "@/commands/fs"
import { Button } from "@/components/ui/button"
import { TimelineEditDialog } from "@/components/timeline/timeline-edit-dialog"
import {
  addTimelineEvent,
  deleteTimelineEvent,
  exportTimelineMarkdown,
  readTimeline,
  updateTimelineEvent,
  type TimelineDraft,
} from "@/lib/timeline-store"
import { useAppStore } from "@/stores/app-store"
import { showToast } from "@/stores/toast-store"
import type { TimelineEvent } from "@/types/timeline"

function compareTimeline(left: TimelineEvent, right: TimelineEvent): number {
  if (left.dateConfidence === "unknown" && right.dateConfidence !== "unknown") {
    return 1
  }
  if (left.dateConfidence !== "unknown" && right.dateConfidence === "unknown") {
    return -1
  }
  return (left.date || "9999").localeCompare(right.date || "9999")
}

export function TimelinePanel() {
  const currentCase = useAppStore((state) => state.currentCase)
  const dataVersion = useAppStore((state) => state.dataVersion)
  const bumpDataVersion = useAppStore((state) => state.bumpDataVersion)
  const [items, setItems] = useState<TimelineEvent[]>([])
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<TimelineEvent | undefined>(undefined)

  useEffect(() => {
    if (!currentCase) {
      setItems([])
      return
    }

    void readTimeline(currentCase.path).then((nextItems) => {
      setItems(nextItems.sort(compareTimeline))
    })
  }, [currentCase, dataVersion])

  const sections = useMemo(() => ({
    exact: items.filter((item) => item.dateConfidence === "exact"),
    approx: items.filter((item) => item.dateConfidence === "approx"),
    unknown: items.filter((item) => item.dateConfidence === "unknown"),
  }), [items])

  if (!currentCase) {
    return null
  }

  async function handleSave(value: TimelineDraft) {
    if (editing) {
      await updateTimelineEvent(currentCase.path, editing.id, value)
      showToast("时间线事件已更新", "success")
    } else {
      await addTimelineEvent(currentCase.path, value)
      showToast("时间线事件已新增", "success")
    }
    bumpDataVersion()
  }

  async function handleDelete(id: string) {
    await deleteTimelineEvent(currentCase.path, id)
    showToast("时间线事件已删除", "success")
    bumpDataVersion()
  }

  async function handleExport() {
    const content = exportTimelineMarkdown(items)
    const filename = `timeline-export-${new Date().toISOString().slice(0, 10)}.md`
    const savedPath = await saveAssistantContent(currentCase.path, "notes", filename, content)
    showToast(`时间线已导出到 ${savedPath}`, "success")
  }

  return (
    <div className="h-full overflow-y-auto p-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-2">
            <h2 className="text-3xl font-semibold tracking-tight">时间线</h2>
            <p className="text-sm text-muted-foreground">按 exact / approx / unknown 三档维护事实事件，便于后续导出与审查。</p>
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => bumpDataVersion()}>
              <RefreshCw className="mr-2 h-4 w-4" />
              重新加载
            </Button>
            <Button type="button" variant="outline" onClick={() => void handleExport()} disabled={items.length === 0}>
              导出 Markdown
            </Button>
            <Button type="button" onClick={() => {
              setEditing(undefined)
              setDialogOpen(true)
            }}>
              <Plus className="mr-2 h-4 w-4" />
              新增
            </Button>
          </div>
        </div>

        {(["exact", "approx", "unknown"] as const).map((section) => (
          <section key={section} className="space-y-3">
            <div className="flex items-center gap-3">
              <div className="h-px flex-1 bg-border" />
              <h3 className="text-lg font-semibold">
                {section === "exact" ? "精确日期" : section === "approx" ? "近似日期" : "日期不明"}
              </h3>
              <div className="h-px flex-1 bg-border" />
            </div>

            <div className="space-y-3">
              {sections[section].map((item) => (
                <article key={item.id} className="rounded-2xl border bg-card p-5 shadow-sm">
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-2">
                      <div className="text-sm text-muted-foreground">{item.date || "日期不明"} / {item.dateConfidence}</div>
                      <h4 className="text-lg font-semibold">{item.event}</h4>
                      <p className="text-sm text-muted-foreground">当事人：{item.parties.join("、") || "未填写"}</p>
                      <p className="text-sm text-muted-foreground">关联材料：{item.refs.join("，") || "未填写"}</p>
                      {item.notes && <p className="text-sm text-muted-foreground">备注：{item.notes}</p>}
                    </div>
                    <div className="flex gap-2">
                      <Button type="button" variant="outline" size="sm" onClick={() => {
                        setEditing(item)
                        setDialogOpen(true)
                      }}>
                        <Pencil className="mr-1 h-3.5 w-3.5" />
                        编辑
                      </Button>
                      <Button type="button" variant="destructive" size="sm" onClick={() => void handleDelete(item.id)}>
                        <Trash2 className="mr-1 h-3.5 w-3.5" />
                        删除
                      </Button>
                    </div>
                  </div>
                </article>
              ))}

              {sections[section].length === 0 && (
                <div className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                  当前分组暂无事件。
                </div>
              )}
            </div>
          </section>
        ))}
      </div>

      <TimelineEditDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        initialValue={editing}
        onSave={handleSave}
      />
    </div>
  )
}
