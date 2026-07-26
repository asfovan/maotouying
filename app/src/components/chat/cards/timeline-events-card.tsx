import { useMemo, useState } from "react"
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ExternalLink,
  FileDown,
  FolderOpen,
} from "lucide-react"
import { fileExists, listDirectory, writeFile } from "@/commands/fs"
import { Button } from "@/components/ui/button"
import { readTimelineEvents } from "@/lib/timeline-events-persistence"
import { getFileName, joinPath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import type { TimelineExtractionAnalysisData } from "@/stores/analysis-result-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import { useTimelineEventsStore } from "@/stores/timeline-events-store"
import type { DateConfidence, TimelineEvent } from "@/types/timeline"

interface TimelineEventsCardProps {
  data: TimelineExtractionAnalysisData
}

function confidenceLabel(confidence: DateConfidence) {
  switch (confidence) {
    case "exact":
      return "精确"
    case "approx":
      return "约"
    case "unknown":
      return "未知"
  }
}

function confidenceClassName(confidence: DateConfidence) {
  switch (confidence) {
    case "exact":
      return "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
    case "approx":
      return "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
    case "unknown":
      return "bg-muted text-muted-foreground"
  }
}

function formatDuration(ms: number) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  if (totalSeconds < 60) {
    return `${totalSeconds} 秒`
  }
  return `${Math.floor(totalSeconds / 60)} 分 ${totalSeconds % 60} 秒`
}

function formatTimeRange(data: TimelineExtractionAnalysisData) {
  const range = data.result.timeRange
  return range ? `${range.earliest} 至 ${range.latest}` : "暂无明确跨度"
}

function sortEvents(events: TimelineEvent[]) {
  return [...events].sort((left, right) => left.date.localeCompare(right.date))
}

function buildTimelineMarkdown(events: TimelineEvent[], data: TimelineExtractionAnalysisData) {
  return [
    "# 案件时间线",
    "",
    `- 本次新增：${data.result.extractedCount} 条`,
    `- 案件累计：${events.length} 条`,
    `- 时间跨度：${formatTimeRange(data)}`,
    "",
    "## 事件",
    "",
    ...(events.length > 0
      ? sortEvents(events).flatMap((event, index) => [
          `### ${index + 1}. ${event.date}`,
          "",
          event.event,
          "",
          `- 日期可信度：${confidenceLabel(event.dateConfidence)}`,
          event.parties.length > 0 ? `- 参与方：${event.parties.join("、")}` : "",
          event.refs.length > 0 ? `- 来源：${event.refs.join("，")}` : "",
          event.notes ? `- 备注：${event.notes}` : "",
          "",
        ].filter(Boolean))
      : ["- 暂无时间线事件", ""]),
  ].join("\n")
}

async function resolveUniqueExportPath(casePath: string) {
  const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, "")
  const baseName = `timeline-${dateStamp}`

  for (let index = 0; index < 100; index += 1) {
    const suffix = index === 0 ? "" : `-${index + 1}`
    const candidate = joinPath(casePath, "drafts", `${baseName}${suffix}.md`)
    if (!(await fileExists(candidate))) {
      return candidate
    }
  }

  return joinPath(casePath, "drafts", `${baseName}-${Date.now()}.md`)
}

export function TimelineEventsCard({ data }: TimelineEventsCardProps) {
  const currentCase = useAppStore((state) => state.currentCase)
  const setActiveView = useAppStore((state) => state.setActiveView)
  const openFileTab = useAppStore((state) => state.openFileTab)
  const setFileTree = useAppStore((state) => state.setFileTree)
  const bumpDataVersion = useAppStore((state) => state.bumpDataVersion)
  const setPreviewFile = useTimelineEventsStore((state) => state.setPreviewFile)
  const [exporting, setExporting] = useState(false)
  const sampleEvents = useMemo(() => sortEvents(data.result.sampleEvents).slice(0, 10), [data])
  const sourceFiles = data.result.sourceFiles.slice(0, 10)
  const casePath = currentCase?.path === data.casePath ? currentCase.path : data.casePath

  const openTimeline = () => {
    const firstRef = sampleEvents.find((event) => event.refs.length > 0)?.refs[0] ?? sourceFiles[0]
    if (firstRef) {
      setPreviewFile(joinPath(casePath, firstRef))
    }
    setActiveView("timeline")
  }

  const openSourceFile = (relativeFilePath: string) => {
    openFileTab(joinPath(casePath, relativeFilePath))
  }

  const handleExport = async () => {
    setExporting(true)
    try {
      const events = await readTimelineEvents(casePath)
      const exportPath = await resolveUniqueExportPath(casePath)
      await writeFile(exportPath, buildTimelineMarkdown(events, data))
      if (currentCase?.path === casePath) {
        setFileTree(await listDirectory(casePath))
        bumpDataVersion()
      }
      showToast(`时间线已导出：${exportPath}`, "success")
    } catch (error) {
      showErrorToast(error, { operation: "导出" })
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="rounded-lg border bg-[#EEEEEA] p-3 text-sm shadow-sm dark:bg-muted">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <CalendarDays className="h-4 w-4 text-emphasis" />
            <span className="font-medium text-foreground">时间线提取</span>
            <span className="rounded-md bg-[#E2E2DE] px-2 py-0.5 text-xs font-medium text-emphasis">
              本次 +{data.result.extractedCount}
            </span>
            <span className="rounded-md bg-[#E2E2DE] px-2 py-0.5 text-xs text-muted-foreground">
              累计 {data.result.mergedCount}
            </span>
          </div>
          <div className="text-xs text-muted-foreground">
            跨度 {formatTimeRange(data)} · 来源 {data.result.sourceFiles.length} 个文件 · {formatDuration(data.result.durationMs)}
          </div>
        </div>
      </div>

      <div className="mt-3 space-y-2">
        {sampleEvents.length > 0 ? (
          sampleEvents.map((event) => (
            <div key={event.id} className="rounded-md border border-[#D6D3CC] bg-[#FAF9F5] px-3 py-2 dark:bg-background">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-[#E2E2DE] px-2 py-0.5 text-xs font-medium text-foreground">
                  {event.date}
                </span>
                <span className={`rounded-md px-2 py-0.5 text-xs ${confidenceClassName(event.dateConfidence)}`}>
                  {confidenceLabel(event.dateConfidence)}
                </span>
              </div>
              <p className="mt-2 leading-6 text-foreground">{event.event}</p>
              {(event.parties.length > 0 || event.refs.length > 0) ? (
                <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                  {event.parties.slice(0, 5).map((party) => (
                    <span key={party} className="rounded-md bg-[#EAEAE7] px-2 py-0.5 text-muted-foreground">
                      {party}
                    </span>
                  ))}
                  {event.refs.slice(0, 2).map((ref) => (
                    <Button unstyled
                      variant="ghost"
                      key={ref}
                      type="button"
                      onClick={() => openSourceFile(ref)}
                      className="inline-flex max-w-full items-center gap-1 rounded-md bg-[#EAEAE7] px-2 py-0.5 text-muted-foreground hover:text-foreground"
                    >
                      <span className="truncate">{getFileName(ref)}</span>
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </Button>
                  ))}
                </div>
              ) : null}
            </div>
          ))
        ) : (
          <div className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
            未提取到明确时间事件
          </div>
        )}
      </div>

      {sourceFiles.length > 0 ? (
        <details className="mt-3 rounded-md border border-[#D6D3CC] bg-transparent p-3">
          <summary className="cursor-pointer select-none text-sm font-medium text-foreground">
            来源文件 {sourceFiles.length}
          </summary>
          <div className="mt-3 flex flex-wrap gap-2">
            {sourceFiles.map((filePath) => (
              <Button unstyled
                variant="ghost"
                key={filePath}
                type="button"
                onClick={() => openSourceFile(filePath)}
                className="inline-flex max-w-full items-center gap-1 rounded-md border border-[#E0DDD6] bg-[#FAF9F5] px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground dark:bg-background"
              >
                <span className="truncate">{filePath}</span>
                <ExternalLink className="h-3 w-3 shrink-0" />
              </Button>
            ))}
          </div>
        </details>
      ) : null}

      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={openTimeline}>
          <FolderOpen className="h-4 w-4" />
          查看完整时间线
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => void handleExport()} disabled={exporting}>
          <FileDown className="h-4 w-4" />
          {exporting ? "导出中..." : "导出为 .md"}
        </Button>
      </div>
    </div>
  )
}

export function DegradedTimelineEventsCard({ summary }: { summary: string }) {
  return (
    <div className="rounded-lg border bg-[#EEEEEA] p-3 text-sm shadow-sm dark:bg-muted">
      <div className="flex items-center gap-2 font-medium text-foreground">
        <CheckCircle2 className="h-4 w-4 text-emphasis" />
        时间线提取
      </div>
      <div className="mt-2 flex items-start gap-2 rounded-md border border-[#D6D3CC] bg-[#FAF9F5] px-3 py-2 text-muted-foreground dark:bg-background">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <p className="whitespace-pre-wrap leading-6">
          {summary || "时间线提取结果详情暂不可用，可前往时间线面板查看完整事件。"}
        </p>
      </div>
    </div>
  )
}
