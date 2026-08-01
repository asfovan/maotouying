import { useEffect, useMemo, useState } from "react"
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CircleAlert,
  Eraser,
  FileText,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  RefreshCw,
  Square,
  Sparkles,
  Trash2,
  X,
} from "lucide-react"
import { TimelineEventEditDialog } from "@/components/timeline/timeline-event-edit-dialog"
import { TimelineFileDrawer } from "@/components/timeline/timeline-file-drawer"
import { WorkflowAccessNotice } from "@/components/workflows/workflow-access-notice"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { clearTimelineEvents } from "@/lib/timeline-events-persistence"
import { clearTimelineIndex } from "@/lib/timeline-index"
import { getFileName, joinPath, normalizePath } from "@/lib/path-utils"
import { useWorkflowActionDecision } from "@/lib/workflow-authorization"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import { useTimelineEventsStore } from "@/stores/timeline-events-store"
import { useTimelineFilesStore } from "@/stores/timeline-files-store"
import { useTimelineGenerationStore } from "@/stores/timeline-generation-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import type { DateConfidence, TimelineEvent } from "@/types/timeline"

type TimelineFilter = "all" | "exact" | "review"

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

const CONFIDENCE_LABELS: Record<DateConfidence, string> = {
  exact: "精确",
  approx: "大约",
  unknown: "不明",
}

function isExactDate(event: TimelineEvent) {
  return event.date !== "unknown" && event.dateConfidence === "exact"
}

function filterTimelineEvents(events: TimelineEvent[], filter: TimelineFilter) {
  if (filter === "exact") {
    return events.filter(isExactDate)
  }
  if (filter === "review") {
    return events.filter((event) => !isExactDate(event))
  }
  return events
}

function formatDayLabel(date: string) {
  if (date === "unknown") {
    return "日期不明"
  }

  const parts = date.split("-")
  if (parts.length === 1) {
    return "仅年份"
  }
  if (parts.length === 2) {
    return `${Number(parts[1])}月`
  }
  return `${Number(parts[1])}月${Number(parts[2])}日`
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
    if (left === "unknown") return 1
    if (right === "unknown") return -1
    return left.localeCompare(right)
  })

  return sortedYears.map((year) => {
    const monthMap = yearMap.get(year)!
    const months = [...monthMap.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([monthKey, dayMap]) => {
        const [, monthNum] = monthKey.split("-")
        return {
          monthLabel: monthNum && monthNum !== "unknown" ? `${Number(monthNum)}月` : "月份待核实",
          monthKey,
          days: [...dayMap.entries()]
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([dayKey, dayEvents]) => ({
              dayLabel: formatDayLabel(dayKey),
              dayKey,
              events: dayEvents,
            })),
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
  const latestKnown = [...groups].reverse().find((group) => group.yearKey !== "unknown")
  const initial = latestKnown ?? groups.at(-1)
  return initial ? [initial.yearKey] : []
}

function resolveTimelineReference(casePath: string, reference: string) {
  const normalized = normalizePath(reference)
  if (/^(?:[A-Za-z]:\/|\/)/.test(normalized)) {
    return normalized
  }
  return normalizePath(joinPath(casePath, normalized.replace(/^\/+/, "")))
}

function progressValue(progress: ReturnType<typeof useTimelineGenerationStore.getState>["progress"]) {
  if (!progress) return 0
  if (progress.status === "done") return 100
  if (progress.status === "scanning") return 5
  const totalChunks = progress.totalChunks ?? 0
  if (totalChunks > 0) {
    const ratio = (progress.processedChunks ?? 0) / totalChunks
    return Math.max(8, Math.min(96, Math.round((0.1 + 0.85 * ratio) * 100)))
  }
  if (progress.totalFiles <= 0) return progress.status === "error" ? 8 : 10
  const ratio = progress.processedFiles / progress.totalFiles
  return Math.max(8, Math.min(96, Math.round(ratio * 100)))
}

function TimelineStatCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="min-w-0 rounded-[16px] border border-[#E4DDD1] bg-[#F2EEE6] px-3.5 py-2.5 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] dark:border-[var(--skill-border)] dark:bg-[var(--skill-muted)]">
      <p className="text-[11px] text-[var(--skill-muted-foreground)]">{label}</p>
      <p className="mt-1 text-sm font-medium tabular-nums text-[var(--skill-foreground)]">{value}</p>
    </div>
  )
}

function TimelineEventCard({
  event,
  canWrite,
  existingTimelinePaths,
  onEdit,
  onRemove,
  onPreviewReference,
}: {
  event: TimelineEvent
  canWrite: boolean
  existingTimelinePaths: Set<string>
  onEdit: (event: TimelineEvent) => void
  onRemove: (event: TimelineEvent) => void
  onPreviewReference: (reference: string) => void
}) {
  return (
    <article className="group rounded-[16px] border border-[var(--skill-border)] bg-[#F6F4EF] px-3 py-2.5 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] dark:bg-[var(--skill-card)]">
      <div className="flex items-start gap-3">
        <p className="min-w-0 flex-1 text-sm leading-6 text-[var(--skill-foreground)]">{event.event}</p>
        <div className="flex shrink-0 items-center gap-0.5 opacity-70 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            tooltip="编辑事件"
            onClick={() => onEdit(event)}
            disabled={!canWrite}
          >
            <Pencil className="size-3.5" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            tooltip="删除事件"
            onClick={() => onRemove(event)}
            disabled={!canWrite}
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Badge
          size="xs"
          className="bg-[#E7E4DB] text-[#5F625D] dark:bg-[var(--skill-muted)] dark:text-[var(--skill-muted-foreground)]"
        >
          日期{CONFIDENCE_LABELS[event.dateConfidence]}
        </Badge>
        {event.parties.map((party) => (
          <Badge
            key={party}
            size="xs"
            className="max-w-48 truncate bg-[#E7E4DB] text-[#5F625D] dark:bg-[var(--skill-muted)] dark:text-[var(--skill-muted-foreground)]"
          >
            {party}
          </Badge>
        ))}
        {event.refs.map((reference) => {
          const normalizedReference = normalizePath(reference).replace(/^\/+/, "")
          const missing = normalizedReference.startsWith("timeline/")
            && !existingTimelinePaths.has(normalizedReference)
          return (
            <Button
              key={reference}
              unstyled
              type="button"
              className={cn(
                "inline-flex h-5 max-w-56 items-center gap-1 rounded-full bg-[#E7E4DB] px-2 text-[10px] text-[#5F625D] transition-colors hover:bg-[#DDD9CF] hover:text-[var(--skill-foreground)] dark:bg-[var(--skill-muted)] dark:text-[var(--skill-muted-foreground)]",
                missing && "text-destructive hover:text-destructive",
              )}
              tooltip={missing ? `来源文件已不存在：${reference}` : `打开来源：${reference}`}
              onClick={() => onPreviewReference(reference)}
            >
              {missing ? (
                <CircleAlert className="size-3 shrink-0" aria-hidden="true" />
              ) : (
                <FileText className="size-3 shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">{reference}</span>
            </Button>
          )
        })}
      </div>

      {event.notes ? (
        <p className="mt-2 border-t border-[var(--skill-border)] pt-2 text-xs leading-5 text-[var(--skill-muted-foreground)]">
          {event.notes}
        </p>
      ) : null}
    </article>
  )
}

function TimelineMonthSection({
  month,
  canWrite,
  existingTimelinePaths,
  onAddEventForDate,
  onEditEvent,
  onRemoveEvent,
  onPreviewReference,
}: {
  month: EventMonthGroup
  canWrite: boolean
  existingTimelinePaths: Set<string>
  onAddEventForDate: (date: string) => void
  onEditEvent: (event: TimelineEvent) => void
  onRemoveEvent: (event: TimelineEvent) => void
  onPreviewReference: (reference: string) => void
}) {
  return (
    <section className="grid gap-2 sm:grid-cols-[76px_minmax(0,1fr)] sm:gap-3">
      <div className="flex items-start gap-1.5 pt-1 sm:flex-col">
        <span className="inline-flex w-fit rounded-full bg-[#E7E4DB] px-2.5 py-1 text-[11px] font-medium text-[#5F625D] dark:bg-[var(--skill-muted)] dark:text-[var(--skill-muted-foreground)]">
          {month.monthLabel}
        </span>
        <span className="px-1 text-[10px] tabular-nums text-[var(--skill-muted-foreground)]">
          {countMonthEvents(month)} 条
        </span>
      </div>

      <div className="space-y-3">
        {month.days.map((day) => (
          <div key={day.dayKey} className="grid gap-2 sm:grid-cols-[104px_minmax(0,1fr)] sm:items-start">
            <div className="flex h-7 items-center gap-1.5 sm:justify-between">
              <span className="text-xs font-medium text-[var(--skill-foreground)]">{day.dayLabel}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                tooltip="在此日期新增事件"
                onClick={() => onAddEventForDate(day.dayKey)}
                disabled={!canWrite}
              >
                <Plus className="size-3.5" aria-hidden="true" />
              </Button>
            </div>

            <div className="space-y-2 border-l border-[#D8D5CC] pl-3 dark:border-[var(--skill-border)]">
              {day.events.map((event) => (
                <TimelineEventCard
                  key={event.id}
                  event={event}
                  canWrite={canWrite}
                  existingTimelinePaths={existingTimelinePaths}
                  onEdit={onEditEvent}
                  onRemove={onRemoveEvent}
                  onPreviewReference={onPreviewReference}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

function TimelineTab({ value, count, children }: { value: TimelineFilter; count: number; children: string }) {
  return (
    <TabsTrigger
      value={value}
      className="z-10 h-7 flex-none rounded-full px-3 text-xs text-[var(--skill-muted-foreground)] data-active:bg-transparent data-active:text-[var(--skill-foreground)] data-active:shadow-none"
    >
      {children}
      <span className="text-[10px] tabular-nums text-[var(--skill-muted-foreground)]">{count}</span>
    </TabsTrigger>
  )
}

export function TimelinePanel({
  timelineFilesCollapsed,
  timelineFilesSidebarId,
  onToggleTimelineFiles,
}: {
  timelineFilesCollapsed: boolean
  timelineFilesSidebarId: string
  onToggleTimelineFiles: () => void
}) {
  const currentCase = useAppStore((state) => state.currentCase)
  const dataVersion = useAppStore((state) => state.dataVersion)
  const llmConfig = useAppStore((state) => state.llmConfig)
  const progress = useTimelineGenerationStore((state) => state.progress)
  const pendingGenerationTarget = useTimelineGenerationStore((state) => state.pendingGenerationTarget)
  const setPendingGenerationTarget = useTimelineGenerationStore((state) => state.setPendingGenerationTarget)
  const abortController = useTimelineGenerationStore((state) => state.abortController)
  const initializeGenerationForCase = useTimelineGenerationStore((state) => state.initializeForCase)
  const startGeneration = useTimelineGenerationStore((state) => state.startGeneration)
  const cancelGeneration = useTimelineGenerationStore((state) => state.cancelGeneration)
  const clearProgress = useTimelineGenerationStore((state) => state.clearProgress)
  const events = useTimelineEventsStore((state) => state.events)
  const loading = useTimelineEventsStore((state) => state.loading)
  const saving = useTimelineEventsStore((state) => state.saving)
  const reloadEvents = useTimelineEventsStore((state) => state.reloadEvents)
  const addEvent = useTimelineEventsStore((state) => state.addEvent)
  const updateEvent = useTimelineEventsStore((state) => state.updateEvent)
  const removeEvent = useTimelineEventsStore((state) => state.removeEvent)
  const setPreviewFile = useTimelineEventsStore((state) => state.setPreviewFile)
  const timelineFiles = useTimelineFilesStore((state) => state.files)
  const refreshTimelineFiles = useTimelineFilesStore((state) => state.refresh)
  const writeDecision = useWorkflowActionDecision("timeline", "mutate")

  const [filter, setFilter] = useState<TimelineFilter>("all")
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set())
  const [editDialog, setEditDialog] = useState<EditDialogState>({
    open: false,
    onSave: () => {},
  })
  const [removeTarget, setRemoveTarget] = useState<TimelineEvent | null>(null)
  const [removing, setRemoving] = useState(false)
  const [clearStage, setClearStage] = useState<"first" | "second" | null>(null)
  const [clearing, setClearing] = useState(false)

  const exactEvents = useMemo(() => events.filter(isExactDate), [events])
  const reviewEvents = useMemo(() => events.filter((event) => !isExactDate(event)), [events])
  const visibleEvents = useMemo(() => filterTimelineEvents(events, filter), [events, filter])
  const groupedEvents = useMemo(() => groupEventsByDate(visibleEvents), [visibleEvents])
  const allYearsExpanded = groupedEvents.length > 0
    && groupedEvents.every((group) => expandedKeys.has(group.yearKey))
  const knownDates = useMemo(() => new Set(
    events.map((event) => event.date).filter((date) => date !== "unknown"),
  ), [events])
  const knownYears = useMemo(() => new Set(
    events
      .map((event) => event.date.split("-")[0])
      .filter((year) => year && year !== "unknown"),
  ), [events])
  const generationRunning = abortController !== null
  const canWrite = writeDecision.allowed
  const writeTooltip = canWrite
    ? ""
    : `${writeDecision.message} ${writeDecision.hint}`
  const existingTimelinePaths = useMemo(
    () => new Set(timelineFiles.map((file) => file.relativePath)),
    [timelineFiles],
  )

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
    if (canWrite) return
    setEditDialog((current) => ({ ...current, open: false }))
    setRemoveTarget(null)
    setClearStage(null)
  }, [canWrite])

  useEffect(() => {
    if (!pendingGenerationTarget || !currentCase) {
      return
    }

    const target = pendingGenerationTarget
    setPendingGenerationTarget(null)
    if (!canWrite) {
      showToast(writeTooltip || "当前无法提取时间线。", "warning")
      return
    }
    void triggerGeneration("file", target)
  }, [canWrite, currentCase, pendingGenerationTarget, setPendingGenerationTarget, writeTooltip])

  if (!currentCase) {
    return (
      <div className="skills-reference-surface flex h-full items-center justify-center bg-[var(--skill-canvas)] p-8 text-center text-sm text-[var(--skill-muted-foreground)]">
        请先打开案件，再查看时间线。
      </div>
    )
  }

  const activeCasePath = currentCase.path

  async function triggerGeneration(mode: "generate" | "update" | "file", targetPath?: string) {
    if (!currentCase || generationRunning || !canWrite) {
      return
    }
    await startGeneration({
      casePath: currentCase.path,
      mode,
      targetFile: mode === "file" ? targetPath : undefined,
      config: llmConfig,
    })
    await refreshTimelineFiles()
  }

  function handleAddEventForDate(date: string) {
    if (!canWrite) return
    setEditDialog({
      open: true,
      initialValue: { date },
      onSave: (value) => void addEvent(value),
    })
  }

  function handleEditEvent(event: TimelineEvent) {
    if (!canWrite) return
    setEditDialog({
      open: true,
      initialValue: event,
      onSave: (value) => void updateEvent(event.id, value),
    })
  }

  function handleAddEventGlobal() {
    if (!canWrite) return
    setEditDialog({
      open: true,
      initialValue: {},
      onSave: (value) => void addEvent(value),
    })
  }

  async function handleConfirmRemove() {
    if (!removeTarget || !canWrite) {
      return
    }

    setRemoving(true)
    try {
      await removeEvent(removeTarget.id)
      setRemoveTarget(null)
    } finally {
      setRemoving(false)
    }
  }

  async function handleConfirmClear() {
    if (!currentCase || !canWrite || clearing) {
      return
    }
    setClearing(true)
    try {
      await clearTimelineEvents(currentCase.path)
      await clearTimelineIndex(currentCase.path)
      await reloadEvents()
      await refreshTimelineFiles()
      useAppStore.getState().bumpDataVersion()
      setClearStage(null)
      showToast("时间线内容已清空，源文件和 OCR 缓存均已保留。", "success")
    } catch (error) {
      showErrorToast(error, { operation: "清空时间线" })
    } finally {
      setClearing(false)
    }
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

  function handlePreviewReference(reference: string) {
    setPreviewFile(resolveTimelineReference(activeCasePath, reference))
  }

  const progressLabel = (() => {
    if (!progress) return ""
    if (progress.status === "scanning") return "正在扫描时间线文件"
    if (progress.status === "extracting") {
      if (progress.detail) return progress.detail
      if ((progress.totalChunks ?? 0) > 0) {
        return `正在分析 ${progress.processedChunks ?? 0}/${progress.totalChunks} 段`
      }
      return progress.totalFiles > 0
        ? `正在读取 ${progress.processedFiles}/${progress.totalFiles} 个文件`
        : "正在读取时间线文件"
    }
    if (progress.status === "done") {
      return `更新完成 · ${progress.processedFiles} 个文件 · ${progress.extractedEvents} 条事件`
    }
    return progress.errorTitle ?? "时间线更新失败"
  })()
  const generationActionLabel = events.length === 0 ? "生成时间线" : "更新时间线"
  const generationActionTooltip = !canWrite
    ? `${generationActionLabel}：${writeTooltip}`
    : timelineFiles.length === 0
      ? `${generationActionLabel}：请先添加时间线文件`
      : generationActionLabel
  const yearsToggleTooltip = groupedEvents.length === 0
    ? "暂无年份可展开"
    : allYearsExpanded
      ? "收起全部年份"
      : "展开全部年份"
  const clearTimelineTooltip = !canWrite
    ? writeTooltip
    : generationRunning
      ? "时间线生成中，暂不能清空"
      : events.length === 0
        ? "暂无时间线内容可清空"
        : "清空全部时间线内容"

  return (
    <>
      <div className="skills-reference-surface flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-[var(--skill-canvas)] text-[var(--skill-foreground)]">
        <TooltipProvider delay={180}>
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--skill-border)] px-4 py-2 sm:px-6">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onToggleTimelineFiles}
            aria-controls={timelineFilesSidebarId}
            aria-expanded={!timelineFilesCollapsed}
            tooltip={timelineFilesCollapsed ? "展开时间线文件" : "折叠时间线文件"}
            tooltipSide="bottom"
          >
            {timelineFilesCollapsed ? (
              <PanelLeftOpen className="size-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="size-4" aria-hidden="true" />
            )}
          </Button>
          <Tabs
            value={filter}
            className="min-w-0 gap-0"
            onValueChange={(value) => {
              if (value === "all" || value === "exact" || value === "review") {
                setFilter(value)
              }
            }}
          >
            <TabsList className="relative h-8 rounded-full bg-[var(--skill-muted)] p-0.5" aria-label="筛选时间线事件">
              <TabsIndicator className="rounded-full bg-[var(--skill-card)] shadow-[0_1px_3px_rgb(31_38_33_/_10%)]" />
              <TimelineTab value="all" count={events.length}>全部</TimelineTab>
              <TimelineTab value="exact" count={exactEvents.length}>日期明确</TimelineTab>
              <TimelineTab value="review" count={reviewEvents.length}>待核实</TimelineTab>
            </TabsList>
          </Tabs>

          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
            {loading || saving ? (
              <span className="mr-1 inline-flex items-center gap-1 text-[10px] text-[var(--skill-muted-foreground)]">
                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                {loading ? "加载中" : "保存中"}
              </span>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              tooltip={yearsToggleTooltip}
              tooltipSide="bottom"
              onClick={() => setExpandedKeys(
                allYearsExpanded
                  ? new Set()
                  : new Set(groupedEvents.map((group) => group.yearKey)),
              )}
              disabled={groupedEvents.length === 0}
            >
              {allYearsExpanded ? (
                <ChevronsDownUp className="size-3.5" aria-hidden="true" />
              ) : (
                <ChevronsUpDown className="size-3.5" aria-hidden="true" />
              )}
            </Button>
            {!generationRunning ? (
              <Tooltip>
                <TooltipTrigger
                  render={(
                    <span
                      className="inline-flex"
                      tabIndex={!canWrite || timelineFiles.length === 0 ? 0 : undefined}
                    />
                  )}
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={generationActionLabel}
                    onClick={() => void triggerGeneration(events.length === 0 ? "generate" : "update")}
                    disabled={!canWrite || timelineFiles.length === 0}
                  >
                    {events.length === 0 ? (
                      <Sparkles className="size-4" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="size-4" aria-hidden="true" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{generationActionTooltip}</TooltipContent>
              </Tooltip>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="rounded-full px-2.5 text-[11px] text-destructive hover:bg-destructive/10 hover:text-destructive"
              tooltip={clearTimelineTooltip}
              tooltipSide="bottom"
              onClick={() => setClearStage("first")}
              disabled={!canWrite || generationRunning || events.length === 0}
            >
              <Eraser className="size-3.5" aria-hidden="true" />
              清空
            </Button>
            <Button
              type="button"
              size="sm"
              className="rounded-full bg-[var(--skill-accent)] px-3 text-[11px] text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
              onClick={handleAddEventGlobal}
              disabled={!canWrite}
              tooltip={!canWrite ? writeTooltip : "新增时间线事件"}
              tooltipSide="bottom"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              新增事件
            </Button>
            </div>
          </div>
        </TooltipProvider>

        <WorkflowAccessNotice decision={writeDecision} />

        <ScrollArea
          fadeEdges
          className="min-h-0 min-w-0 flex-1 [--scroll-fade-color:var(--skill-canvas)]"
        >
          <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-3 px-4 py-3 sm:px-6 lg:px-8">
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              <TimelineStatCard label="事件" value={events.length} />
              <TimelineStatCard label="日期" value={knownDates.size} />
              <TimelineStatCard label="年份" value={knownYears.size} />
              <TimelineStatCard label="待核实" value={reviewEvents.length} />
            </div>

            {progress ? (
              <section
                className={cn(
                  "rounded-[16px] border bg-[var(--skill-card)] px-3.5 py-3 shadow-[0_1px_2px_rgb(31_38_33_/_3%)]",
                  progress.status === "error" ? "border-destructive/30" : "border-[var(--skill-border)]",
                )}
              >
                <div className="flex items-start gap-2.5">
                  {progress.status === "error" ? (
                    <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
                  ) : progress.status === "done" ? (
                    <CalendarDays className="mt-0.5 size-4 shrink-0 text-[var(--skill-accent)]" aria-hidden="true" />
                  ) : (
                    <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-[var(--skill-accent)]" aria-hidden="true" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1">
                      <p className={cn("min-w-0 truncate text-xs font-medium", progress.status === "error" && "text-destructive")}>
                        {progressLabel}
                      </p>
                      {generationRunning ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          className="shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                          tooltip="取消生成"
                          onClick={cancelGeneration}
                        >
                          <Square className="size-3 fill-current" aria-hidden="true" />
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          className="ml-auto shrink-0"
                          tooltip="关闭状态提示"
                          onClick={clearProgress}
                        >
                          <X className="size-3.5" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                    {progress.error ? (
                      <p className="mt-1 break-words text-[11px] leading-5 text-destructive/85">{progress.error}</p>
                    ) : progress.currentFile ? (
                      <p className="mt-1 truncate text-[10px] text-[var(--skill-muted-foreground)]">
                        {getFileName(progress.currentFile)}
                        {progress.currentChunk && progress.currentFileChunks
                          ? ` · 第 ${progress.currentChunk}/${progress.currentFileChunks} 段`
                          : ""}
                      </p>
                    ) : null}
                    <Progress
                      value={progressValue(progress)}
                      className={cn(
                        "mt-2 h-1 bg-[#E7E4DB] dark:bg-[var(--skill-muted)]",
                        progress.status === "error" && "[&_[data-slot=progress-indicator]]:bg-destructive",
                      )}
                    />
                  </div>
                </div>
              </section>
            ) : null}

            {loading && events.length === 0 ? (
              <div className="flex min-h-52 items-center justify-center gap-2 text-xs text-[var(--skill-muted-foreground)]">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                正在加载时间线...
              </div>
            ) : events.length === 0 ? (
              <div className="flex min-h-56 flex-col items-center justify-center rounded-[20px] border border-dashed border-[var(--skill-border-strong)] bg-[var(--skill-card)] px-6 py-10 text-center">
                <div className="flex size-11 items-center justify-center rounded-2xl bg-[var(--skill-icon-surface)] text-[var(--skill-icon)]">
                  <CalendarDays className="size-5" aria-hidden="true" />
                </div>
                <h2 className="mt-3 text-sm font-medium">还没有时间线事件</h2>
                <p className="mt-1 max-w-md text-xs leading-5 text-[var(--skill-muted-foreground)]">
                  {canWrite
                    ? "先在左侧添加时间线文件，再使用顶部按钮生成；也可以手动新增事件。"
                    : "可以继续准备和预览时间线文件；完成工作流授权验证后可生成或新增事件。"}
                </p>
              </div>
            ) : visibleEvents.length === 0 ? (
              <div className="flex min-h-44 flex-col items-center justify-center rounded-[20px] border border-dashed border-[var(--skill-border-strong)] px-6 py-8 text-center">
                <p className="text-sm font-medium">当前筛选下暂无事件</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-3 rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] shadow-none"
                  onClick={() => setFilter("all")}
                >
                  查看全部
                </Button>
              </div>
            ) : (
              <div className="space-y-3 pb-2">
                {groupedEvents.map((group) => {
                  const isExpanded = expandedKeys.has(group.yearKey)
                  const eventCount = countGroupEvents(group)
                  const dateCount = countDateGroups([group])

                  return (
                    <section
                      key={group.yearKey}
                      className={cn(
                        "overflow-hidden rounded-[16px] transition-colors",
                        isExpanded
                          ? "bg-[#F2EEE6] dark:bg-[var(--skill-muted)]"
                          : "bg-transparent hover:bg-[#F2EEE6] dark:hover:bg-[var(--skill-muted)]",
                      )}
                    >
                      <Button
                        unstyled
                        type="button"
                        onClick={() => toggleExpanded(group.yearKey)}
                        className="flex min-h-12 w-full items-center gap-3 px-3.5 py-2.5 text-left"
                      >
                        <span className="inline-flex min-w-20 shrink-0 justify-center rounded-full bg-[#F2EEE6] px-3 py-1 text-xs font-medium text-[#5F625D] dark:bg-[var(--skill-muted)] dark:text-[var(--skill-muted-foreground)]">
                          {group.yearLabel}
                        </span>
                        <span className="min-w-0 flex-1 text-[11px] text-[var(--skill-muted-foreground)]">
                          {group.months.length} 个月份 · {dateCount} 个日期 · {eventCount} 条事件
                        </span>
                        {isExpanded ? (
                          <ChevronDown className="size-4 shrink-0 text-[var(--skill-muted-foreground)]" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="size-4 shrink-0 text-[var(--skill-muted-foreground)]" aria-hidden="true" />
                        )}
                      </Button>

                      {isExpanded ? (
                        <div className="space-y-4 border-t border-[#D8D5CC] px-3.5 py-3.5 dark:border-[var(--skill-border)]">
                          {group.months.map((month) => (
                            <TimelineMonthSection
                              key={month.monthKey}
                              month={month}
                              canWrite={canWrite}
                              existingTimelinePaths={existingTimelinePaths}
                              onAddEventForDate={handleAddEventForDate}
                              onEditEvent={handleEditEvent}
                              onRemoveEvent={setRemoveTarget}
                              onPreviewReference={handlePreviewReference}
                            />
                          ))}
                        </div>
                      ) : null}
                    </section>
                  )
                })}
              </div>
            )}
          </div>
        </ScrollArea>
      </div>

      <TimelineFileDrawer />

      <TimelineEventEditDialog
        open={editDialog.open}
        onOpenChange={(open) => setEditDialog((current) => ({ ...current, open }))}
        initialValue={editDialog.initialValue}
        onSave={editDialog.onSave}
      />

      <AlertDialog
        open={removeTarget !== null}
        onOpenChange={(open) => {
          if (!open && !removing) {
            setRemoveTarget(null)
          }
        }}
      >
        <AlertDialogContent size="sm" className="skills-reference-surface bg-[var(--skill-card)] text-[var(--skill-foreground)]">
          <AlertDialogHeader>
            <AlertDialogTitle>删除这条时间线事件？</AlertDialogTitle>
            <AlertDialogDescription className="text-xs leading-5 text-[var(--skill-muted-foreground)]">
              删除后会立即写入案件时间线文件，此操作无法撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="border-[var(--skill-border)] bg-[var(--skill-muted)]">
            <AlertDialogCancel
              className="rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] px-4 shadow-none"
              disabled={removing}
            >
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              className="rounded-full px-4 shadow-none"
              disabled={removing || !canWrite}
              onClick={() => void handleConfirmRemove()}
            >
              {removing ? "删除中..." : "确认删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={clearStage !== null}
        onOpenChange={(open) => {
          if (!open && !clearing) setClearStage(null)
        }}
      >
        <AlertDialogContent size="sm" className="skills-reference-surface bg-[#FAF9F5] text-[var(--skill-foreground)]">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {clearStage === "second" ? "再次确认清空时间线" : "清空全部时间线内容？"}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-xs leading-5 text-[var(--skill-muted-foreground)]">
              {clearStage === "second"
                ? "这是最后一次确认。全部自动及手工事件都会被删除，之后需要重新生成。"
                : "此操作会清空时间线事件和提取状态，但保留左侧源文件与 OCR 缓存。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="border-[var(--skill-border)] bg-[#F2EEE6]">
            <AlertDialogCancel disabled={clearing}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="ghost"
              className="bg-destructive/10 text-destructive shadow-none hover:bg-destructive/10 hover:text-destructive"
              disabled={clearing || !canWrite}
              onClick={(event) => {
                if (clearStage === "first") {
                  event.preventDefault()
                  setClearStage("second")
                  return
                }
                event.preventDefault()
                void handleConfirmClear()
              }}
            >
              {clearing
                ? "清空中..."
                : "确认清空"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
