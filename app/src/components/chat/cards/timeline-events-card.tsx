import { useMemo, useState } from "react"
import {
  AlertTriangle,
  CalendarDays,
  FileDown,
  Files,
  FolderOpen,
} from "lucide-react"
import { fileExists, listDirectory, writeFile } from "@/commands/fs"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ChatFileRef } from "@/components/chat/blocks/chat-file-ref"
import { ChatProcessLine } from "@/components/chat/blocks/chat-process-line"
import { ChatResultCard } from "@/components/chat/blocks/chat-result-card"
import { readTimelineEvents } from "@/lib/timeline-events-persistence"
import { joinPath } from "@/lib/path-utils"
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
    <ChatResultCard
      icon={CalendarDays}
      title="时间线提取"
      headerMeta={
        <>
          <Badge variant="primary" size="xs">本次 +{data.result.extractedCount}</Badge>
          <Badge variant="muted" size="xs">累计 {data.result.mergedCount}</Badge>
        </>
      }
      subtitle={`跨度 ${formatTimeRange(data)} · 来源 ${data.result.sourceFiles.length} 个文件 · ${formatDuration(data.result.durationMs)}`}
      actions={
        <>
          <Button type="button" variant="outline" size="sm" onClick={() => void handleExport()} disabled={exporting}>
            <FileDown className="h-4 w-4" />
            {exporting ? "导出中..." : "导出为 .md"}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={openTimeline}>
            <FolderOpen className="h-4 w-4" />
            查看完整时间线
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        {sampleEvents.length > 0 ? (
          sampleEvents.map((event) => (
            <div key={event.id} className="rounded-md border border-border bg-card px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="primary" size="sm">{event.date}</Badge>
                <span className={`rounded-md px-2 py-0.5 text-xs ${confidenceClassName(event.dateConfidence)}`}>
                  {confidenceLabel(event.dateConfidence)}
                </span>
              </div>
              <p className="mt-2 leading-6 text-foreground">{event.event}</p>
              {(event.parties.length > 0 || event.refs.length > 0) ? (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                  {event.parties.slice(0, 5).map((party) => (
                    <Badge key={party} variant="muted" size="sm">{party}</Badge>
                  ))}
                  {event.refs.slice(0, 2).map((ref) => (
                    <ChatFileRef key={ref} path={ref} onOpen={openSourceFile} />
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

      {sourceFiles.length > 0 ? (
        <ChatProcessLine
          status="neutral"
          icon={Files}
          title="来源文件"
          meta={[`${sourceFiles.length} 个`]}
        >
          <div className="flex flex-wrap gap-2 pt-1">
            {sourceFiles.map((filePath) => (
              <ChatFileRef key={filePath} path={filePath} showFullPath onOpen={openSourceFile} />
            ))}
          </div>
        </ChatProcessLine>
      ) : null}
      </div>
    </ChatResultCard>
  )
}

export function DegradedTimelineEventsCard({ summary }: { summary: string }) {
  return (
    <ChatResultCard
      icon={CalendarDays}
      title="时间线提取"
      headerMeta={<Badge variant="warning" size="xs">详情不可用</Badge>}
    >
      <div className="flex items-start gap-2 rounded-md border border-border bg-card px-3 py-2 text-muted-foreground">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <p className="whitespace-pre-wrap leading-6">
          {summary || "时间线提取结果详情暂不可用，可前往时间线面板查看完整事件。"}
        </p>
      </div>
    </ChatResultCard>
  )
}
