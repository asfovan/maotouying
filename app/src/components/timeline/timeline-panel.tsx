import { useEffect, useMemo, useRef, useState } from "react"
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Loader2,
  Minus,
  Pencil,
  Plus,
  X,
} from "lucide-react"
import { readFile } from "@/commands/fs"
import { FilePreview } from "@/components/editor/file-preview"
import { TimelineEventEditDialog } from "@/components/timeline/timeline-event-edit-dialog"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { getFileCategory, isBinary } from "@/lib/file-types"
import { TIMELINE_SUPPORTED_EXTENSIONS } from "@/lib/timeline-generator"
import { dirname } from "@/lib/path-utils"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import { useTimelineEventsStore } from "@/stores/timeline-events-store"
import { useTimelineGenerationStore } from "@/stores/timeline-generation-store"
import type { TimelineEvent } from "@/types/timeline"

interface EventDayGroup {
  dayLabel: string
  dayKey: string
  events: TimelineEvent[]
}

interface EventMonthGroup {
  monthLabel: string
  monthKey: string
  days: EventDayGroup[]
}

interface EventGroup {
  yearLabel: string
  yearKey: string
  months: EventMonthGroup[]
}

interface EditDialogState {
  open: boolean
  initialValue?: Partial<TimelineEvent>
  onSave: (value: Omit<TimelineEvent, "id" | "createdAt" | "updatedAt">) => void
}

function groupEventsByDate(events: TimelineEvent[]): EventGroup[] {
  const yearMap = new Map<string, Map<string, Map<string, TimelineEvent[]>>>()

  for (const event of events) {
    const parts = event.date.split("-")
    const year = parts[0] && parts[0] !== "unknown" ? parts[0] : "unknown"
    const month = parts[1] ?? ""

    if (!yearMap.has(year)) {
      yearMap.set(year, new Map())
    }

    const monthMap = yearMap.get(year)!
    const monthKey = month ? `${year}-${month}` : `${year}-unknown`
    if (!monthMap.has(monthKey)) {
      monthMap.set(monthKey, new Map())
    }

    const dayMap = monthMap.get(monthKey)!
    const dayKey = event.date
    if (!dayMap.has(dayKey)) {
      dayMap.set(dayKey, [])
    }

    dayMap.get(dayKey)!.push(event)
  }

  const sortedYears = [...yearMap.keys()].sort((left, right) => {
    if (left === "unknown") {
      return 1
    }
    if (right === "unknown") {
      return -1
    }
    return left.localeCompare(right)
  })

  return sortedYears.map((year) => {
    const monthMap = yearMap.get(year)!
    const months = [...monthMap.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([monthKey, dayMap]) => {
        const [, monthNum] = monthKey.split("-")
        const monthLabel = monthNum && monthNum !== "unknown" ? `${Number(monthNum)}月` : "待补月份"
        const days = [...dayMap.entries()]
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([dayKey, dayEvents]) => {
            const parts = dayKey.split("-")
            const dayNum = parts[2]
            const monthPart = parts[1] ? `${Number(parts[1])}月` : ""
            const dayLabel =
              dayKey === "unknown"
                ? "日期不明"
                : dayNum
                  ? `${monthPart}${Number(dayNum)}日`
                  : monthPart || "待核实日期"

            return {
              dayLabel,
              dayKey,
              events: dayEvents,
            }
          })

        return {
          monthLabel,
          monthKey,
          days,
        }
      })

    return {
      yearLabel: year === "unknown" ? "日期不明" : `${year}年`,
      yearKey: year,
      months,
    }
  })
}

function countMonthEvents(month: EventMonthGroup) {
  return month.days.reduce((sum, day) => sum + day.events.length, 0)
}

function countGroupEvents(group: EventGroup) {
  return group.months.reduce((sum, month) => sum + countMonthEvents(month), 0)
}

function countDateGroups(groups: EventGroup[]) {
  return groups.reduce((sum, group) => (
    sum + group.months.reduce((monthSum, month) => monthSum + month.days.length, 0)
  ), 0)
}

function collectInitialExpandedKeys(groups: EventGroup[]) {
  const latest = groups.at(-1)
  return latest ? [latest.yearKey] : []
}

function TimelineEventCard({
  event,
  onEdit,
  onRemove,
}: {
  event: TimelineEvent
  onEdit: (event: TimelineEvent) => void
  onRemove: (id: string) => void
}) {
  return (
    <div className="group rounded-xl border bg-background/90 px-3 py-2.5">
      <div className="flex items-start gap-2">
        <button
          type="button"
          onClick={() => onRemove(event.id)}
          className="mt-0.5 shrink-0 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100"
          title="删除"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>

        <div className="min-w-0 flex-1">
          <p className="text-sm leading-6 text-foreground">{event.event}</p>

          {(event.refs.length > 0 || event.parties.length > 0 || event.notes || event.dateConfidence !== "exact") ? (
            <div className="mt-2 space-y-1 text-xs text-muted-foreground">
              {event.dateConfidence !== "exact" ? <div>日期可信度：{event.dateConfidence}</div> : null}
              {event.refs.length > 0 ? <div>来源：{event.refs.join("，")}</div> : null}
              {event.parties.length > 0 ? <div>当事人：{event.parties.join("，")}</div> : null}
              {event.notes ? <div>备注：{event.notes}</div> : null}
            </div>
          ) : null}
        </div>

        <button
          type="button"
          onClick={() => onEdit(event)}
          className="mt-0.5 shrink-0 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:bg-accent group-hover:opacity-100"
          title="编辑"
        >
          <Pencil className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}

function TimelineMonthSection({
  month,
  onAddEventForDate,
  onEditEvent,
  onRemoveEvent,
}: {
  month: EventMonthGroup
  onAddEventForDate: (date: string) => void
  onEditEvent: (event: TimelineEvent) => void
  onRemoveEvent: (id: string) => void
}) {
  return (
    <section className="grid gap-2 md:grid-cols-[76px_1fr] md:gap-3">
      <div className="flex items-center gap-2 pt-1">
        <span className="inline-flex items-center rounded-full border border-border/70 bg-muted/35 px-2.5 py-1 text-xs font-medium text-foreground">
          {month.monthLabel}
        </span>
        <span className="text-xs text-muted-foreground">{countMonthEvents(month)} 条</span>
      </div>

      <div className="space-y-3">
        {month.days.map((day) => (
          <div key={day.dayKey} className="grid gap-2 md:grid-cols-[112px_1fr] md:items-start">
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-sm font-medium text-foreground">{day.dayLabel}</span>
              <button
                type="button"
                onClick={() => onAddEventForDate(day.dayKey)}
                className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                title="在此日期下新增事件"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-2">
              {day.events.map((event) => (
                <TimelineEventCard
                  key={event.id}
                  event={event}
                  onEdit={onEditEvent}
                  onRemove={onRemoveEvent}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

export function TimelinePanel() {
  const currentCase = useAppStore((state) => state.currentCase)
  const dataVersion = useAppStore((state) => state.dataVersion)
  const llmConfig = useAppStore((state) => state.llmConfig)
  const progress = useTimelineGenerationStore((state) => state.progress)
  const pendingGenerationTarget = useTimelineGenerationStore((state) => state.pendingGenerationTarget)
  const setPendingGenerationTarget = useTimelineGenerationStore((state) => state.setPendingGenerationTarget)
  const setTargetDirectory = useTimelineGenerationStore((state) => state.setTargetDirectory)
  const abortController = useTimelineGenerationStore((state) => state.abortController)
  const initializeGenerationForCase = useTimelineGenerationStore((state) => state.initializeForCase)
  const startGeneration = useTimelineGenerationStore((state) => state.startGeneration)
  const cancelGeneration = useTimelineGenerationStore((state) => state.cancelGeneration)
  const events = useTimelineEventsStore((state) => state.events)
  const loading = useTimelineEventsStore((state) => state.loading)
  const saving = useTimelineEventsStore((state) => state.saving)
  const previewFile = useTimelineEventsStore((state) => state.previewFile)
  const reloadEvents = useTimelineEventsStore((state) => state.reloadEvents)
  const addEvent = useTimelineEventsStore((state) => state.addEvent)
  const updateEvent = useTimelineEventsStore((state) => state.updateEvent)
  const removeEvent = useTimelineEventsStore((state) => state.removeEvent)
  const setPreviewFile = useTimelineEventsStore((state) => state.setPreviewFile)

  const [previewContent, setPreviewContent] = useState("")
  const [previewWidth, setPreviewWidth] = useState(460)
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set())
  const [editDialog, setEditDialog] = useState<EditDialogState>({
    open: false,
    onSave: () => {},
  })

  const layoutRef = useRef<HTMLDivElement>(null)
  const groupedEvents = useMemo(() => groupEventsByDate(events), [events])
  const generationRunning = abortController !== null

  useEffect(() => {
    initializeGenerationForCase(currentCase?.path ?? null)
  }, [currentCase?.path, initializeGenerationForCase])

  useEffect(() => {
    if (!currentCase) {
      return
    }

    void useTimelineEventsStore.getState().initializeForCase(currentCase.path)
  }, [currentCase?.path])

  useEffect(() => {
    if (!currentCase) {
      return
    }

    void reloadEvents()
  }, [currentCase, dataVersion, reloadEvents])

  useEffect(() => {
    if (!previewFile) {
      setPreviewContent("")
      return
    }

    if (isBinary(getFileCategory(previewFile))) {
      setPreviewContent("")
      return
    }

    let cancelled = false

    readFile(previewFile)
      .then((content) => {
        if (!cancelled) {
          setPreviewContent(content)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPreviewContent("")
        }
      })

    return () => {
      cancelled = true
    }
  }, [previewFile])

  useEffect(() => {
    const validKeys = new Set(groupedEvents.map((group) => group.yearKey))

    setExpandedKeys((current) => {
      const next = new Set([...current].filter((key) => validKeys.has(key)))
      if (next.size > 0) {
        return next
      }

      return new Set(collectInitialExpandedKeys(groupedEvents))
    })
  }, [groupedEvents])

  useEffect(() => {
    if (!pendingGenerationTarget || !currentCase) {
      return
    }

    const target = pendingGenerationTarget
    setPendingGenerationTarget(null)
    void triggerGenerationForPath(target)
  }, [currentCase, pendingGenerationTarget, setPendingGenerationTarget])

  if (!currentCase) {
    return null
  }

  async function triggerGenerationForPath(targetPath: string) {
    if (!currentCase || generationRunning) {
      return
    }

    const ext = (targetPath.split(".").pop() ?? "").toLowerCase()
    const isFile = TIMELINE_SUPPORTED_EXTENSIONS.has(ext)
    const nextTargetDirectory = isFile ? dirname(targetPath) : targetPath

    setTargetDirectory(nextTargetDirectory)
    await startGeneration({
      casePath: currentCase.path,
      targetDirectory: nextTargetDirectory,
      targetFile: isFile ? targetPath : undefined,
      config: llmConfig,
    })
  }

  function handlePreviewResizeStart(event: React.MouseEvent<HTMLDivElement>) {
    event.preventDefault()
    document.body.style.cursor = "col-resize"
    document.body.style.userSelect = "none"

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (!layoutRef.current) {
        return
      }

      const rect = layoutRef.current.getBoundingClientRect()
      const maxWidth = Math.max(360, Math.min(820, rect.width * 0.7))
      const nextWidth = rect.right - moveEvent.clientX

      setPreviewWidth(Math.max(360, Math.min(maxWidth, nextWidth)))
    }

    const handleMouseUp = () => {
      document.body.style.cursor = ""
      document.body.style.userSelect = ""
      document.removeEventListener("mousemove", handleMouseMove)
      document.removeEventListener("mouseup", handleMouseUp)
    }

    document.addEventListener("mousemove", handleMouseMove)
    document.addEventListener("mouseup", handleMouseUp)
  }

  function handleAddEventForDate(date: string) {
    setEditDialog({
      open: true,
      initialValue: { date },
      onSave: (value) => void addEvent(value),
    })
  }

  function handleEditEvent(event: TimelineEvent) {
    setEditDialog({
      open: true,
      initialValue: event,
      onSave: (value) => void updateEvent(event.id, value),
    })
  }

  function handleRemoveEvent(id: string) {
    void removeEvent(id)
  }

  function handleAddEventGlobal() {
    setEditDialog({
      open: true,
      initialValue: {},
      onSave: (value) => void addEvent(value),
    })
  }

  function handleCancelGeneration() {
    cancelGeneration()
  }

  function toggleExpanded(key: string) {
    setExpandedKeys((current) => {
      const next = new Set(current)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }

  function handleExpandAll() {
    setExpandedKeys(new Set(groupedEvents.map((group) => group.yearKey)))
  }

  function handleCollapseAll() {
    setExpandedKeys(new Set())
  }

  const statusText = (() => {
    if (loading) {
      return "加载中..."
    }
    if (saving) {
      return "保存中..."
    }
    if (progress?.status === "scanning") {
      return "正在扫描文件..."
    }
    if (progress?.status === "extracting") {
      const parts: string[] = ["提取中"]
      if (progress.totalFiles > 0) {
        parts.push(`第 ${progress.processedFiles + 1}/${progress.totalFiles} 个文件`)
      }
      if (progress.extractedEvents > 0) {
        parts.push(`已提取 ${progress.extractedEvents} 条`)
      }
      return parts.join(" · ")
    }
    if (progress?.status === "done") {
      return `已提取 ${progress.extractedEvents} 条事件`
    }
    if (progress?.status === "error") {
      return "生成失败"
    }
    return events.length > 0 ? `共 ${events.length} 条事件` : "就绪"
  })()

  return (
    <>
      <div className="flex h-full min-h-0" ref={layoutRef}>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center justify-between border-b px-4 py-2">
            <div className="min-w-0">
              <div className="text-sm font-medium">时间线</div>
              <div className="text-xs text-muted-foreground">{statusText} · timeline-events.json</div>
            </div>

            <div className="flex items-center gap-2">
              {progress?.status === "extracting" ? (
                <Button type="button" variant="outline" size="sm" onClick={handleCancelGeneration}>
                  <X className="mr-1 h-3.5 w-3.5" />
                  取消生成
                </Button>
              ) : null}
              <Button type="button" variant="outline" size="sm" onClick={handleAddEventGlobal}>
                <Plus className="mr-1 h-3.5 w-3.5" />
                新增事件
              </Button>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col p-4">
            {progress?.status === "error" && progress.error ? (
              <div className="mb-4 rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">
                {progress.error}
              </div>
            ) : null}

            {loading ? (
              <div className="flex min-h-0 flex-1 items-center justify-center rounded-xl border bg-background text-sm text-muted-foreground">
                <div className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>加载中...</span>
                </div>
              </div>
            ) : events.length === 0 ? (
              <div className="flex min-h-0 flex-1 items-center justify-center rounded-xl border border-dashed px-8 text-center text-sm text-muted-foreground">
                暂无时间线事件。请在材料面板右键文件，选择“生成时间线”。
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                <div className="mb-4 rounded-2xl border bg-card px-4 py-3 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-muted text-emphasis">
                        <CalendarDays className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-base font-semibold text-foreground">事实时间线</div>
                        <div className="text-xs text-muted-foreground">
                          按年月日分组管理事件，支持直接增改删。
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span className="rounded-full bg-muted px-3 py-1">年份 {groupedEvents.length}</span>
                      <span className="rounded-full bg-muted px-3 py-1">日期 {countDateGroups(groupedEvents)}</span>
                      <span className="rounded-full bg-muted px-3 py-1">事件 {events.length}</span>
                      <Button type="button" variant="outline" size="sm" onClick={handleExpandAll}>
                        展开全部
                      </Button>
                      <Button type="button" variant="outline" size="sm" onClick={handleCollapseAll}>
                        收起全部
                      </Button>
                    </div>
                  </div>
                </div>

                <div className="relative">
                  <span className="absolute bottom-0 left-8 top-0 w-px bg-border sm:left-10" />

                  <div className="space-y-0">
                    {groupedEvents.map((group) => {
                      const isExpanded = expandedKeys.has(group.yearKey)
                      const eventCount = countGroupEvents(group)

                      return (
                        <section key={group.yearKey} className="relative pb-5 last:pb-0">
                          <div className="absolute left-0 top-0 flex w-16 justify-center sm:w-20">
                            <button
                              type="button"
                              onClick={() => toggleExpanded(group.yearKey)}
                              className={cn(
                                "inline-flex min-h-10 items-center justify-center rounded-full border px-3 py-2 text-xs font-semibold transition-colors sm:text-sm",
                                isExpanded
                                  ? "border-primary/30 bg-muted text-emphasis shadow-sm"
                                  : "border-border bg-background text-foreground hover:border-primary/20 hover:bg-surface-hover",
                              )}
                            >
                              {group.yearLabel}
                            </button>
                          </div>

                          <div className="ml-20 rounded-2xl border bg-card shadow-sm sm:ml-24">
                            <button
                              type="button"
                              onClick={() => toggleExpanded(group.yearKey)}
                              className="flex w-full items-start justify-between gap-4 px-4 py-3 text-left transition-colors hover:bg-surface-hover"
                            >
                              <div className="min-w-0 space-y-1.5">
                                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                                  <span className="rounded-full bg-muted px-2.5 py-1">
                                    月份 {group.months.length}
                                  </span>
                                  <span className="rounded-full bg-muted px-2.5 py-1">
                                    日期 {group.months.reduce((sum, month) => sum + month.days.length, 0)}
                                  </span>
                                  <span className="rounded-full bg-muted px-2.5 py-1">
                                    事件 {eventCount}
                                  </span>
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  {group.months.length > 0 ? "展开后可直接编辑事件与文件来源。" : "当前年份暂无事件。"}
                                </div>
                              </div>

                              <div className="flex shrink-0 items-center gap-2 pt-1 text-xs text-muted-foreground">
                                <span>{isExpanded ? "收起" : "展开"}</span>
                                {isExpanded ? (
                                  <ChevronDown className="h-4 w-4" />
                                ) : (
                                  <ChevronRight className="h-4 w-4" />
                                )}
                              </div>
                            </button>

                            {isExpanded ? (
                              <div className="space-y-4 border-t px-4 py-4">
                                {group.months.map((month) => (
                                  <TimelineMonthSection
                                    key={month.monthKey}
                                    month={month}
                                    onAddEventForDate={handleAddEventForDate}
                                    onEditEvent={handleEditEvent}
                                    onRemoveEvent={handleRemoveEvent}
                                  />
                                ))}
                              </div>
                            ) : null}
                          </div>
                        </section>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {previewFile ? (
          <>
            <div
              className="w-1.5 shrink-0 cursor-col-resize bg-border/40 transition-colors hover:bg-surface-hover active:bg-control-pressed"
              onMouseDown={handlePreviewResizeStart}
            />
            <TimelinePreviewPanel
              filePath={previewFile}
              textContent={previewContent}
              events={events}
              width={previewWidth}
              onClose={() => setPreviewFile(null)}
            />
          </>
        ) : null}
      </div>

      <TimelineEventEditDialog
        open={editDialog.open}
        onOpenChange={(open) => setEditDialog((current) => ({ ...current, open }))}
        initialValue={editDialog.initialValue}
        onSave={editDialog.onSave}
      />
    </>
  )
}

function TimelinePreviewPanel({
  filePath,
  textContent,
  events,
  width,
  onClose,
}: {
  filePath: string
  textContent: string
  events: TimelineEvent[]
  width: number
  onClose: () => void
}) {
  const fileName = filePath.split("/").pop() ?? filePath
  const fileEvents = events.filter((event) => (
    event.refs.some((ref) => filePath.endsWith(ref) || filePath.includes(ref))
  ))

  return (
    <div
      className="flex min-w-[22rem] max-w-[70%] shrink-0 flex-col bg-background"
      style={{ width }}
    >
      <div className="flex items-center justify-between border-b px-3 py-2">
        <span className="truncate text-sm font-medium">{fileName}</span>
        <button type="button" onClick={onClose} className="ml-2 shrink-0 rounded p-0.5 hover:bg-accent">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="min-h-0 flex-[3] overflow-auto border-b">
        <FilePreview filePath={filePath} textContent={textContent} hideContentHeader />
      </div>

      <div className="flex min-h-0 flex-[2] flex-col">
        <div className="border-b px-3 py-2 text-xs font-medium text-muted-foreground">
          本文件抽取事件（{fileEvents.length} 条）
        </div>
        {fileEvents.length === 0 ? (
          <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
            该文件暂无抽取事件
          </div>
        ) : (
          <ScrollArea className="flex-1">
            <div className="space-y-2 p-3">
              {fileEvents.map((event) => (
                <div key={event.id} className="rounded-lg border bg-muted/30 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-emphasis">
                      {event.date}
                    </span>
                  </div>
                  <p className="mt-1 text-sm">{event.event}</p>
                </div>
              ))}
            </div>
          </ScrollArea>
        )}
      </div>
    </div>
  )
}
