import { createDirectory, listDirectory, readFile } from "@/commands/fs"
import { readDocumentAsMarkdown } from "@/commands/documents"
import { getOcrAvailabilityFromConfig } from "@/hooks/use-llm-config-for-ocr"
import {
  buildGlobalOcrCachePath,
  readGlobalOcrCache,
  writeGlobalOcrCache,
} from "@/lib/ocr-cache"
import {
  streamChat,
  type ChatMessage,
  type ToolCallRequest,
  type ToolDefinition,
} from "@/lib/llm-client"
import { upsertTimelineRecord } from "@/lib/timeline-index"
import { dirname, normalizePath, relativePath } from "@/lib/path-utils"
import { parseTimelineMarkdown } from "@/lib/timeline-parser"
import { readTimeline, writeTimeline } from "@/lib/timeline-store"
import type { LlmConfig } from "@/stores/app-store"
import type { FileNode } from "@/types/case"

export interface TimelineEvent {
  date: string
  event: string
  source: string
}

export interface TimelineGenerationProgress {
  totalFiles: number
  processedFiles: number
  currentFile: string
  extractedEvents: number
  status: "scanning" | "extracting" | "done" | "error"
  error?: string
}

export function getTimelineGenerationConfigError(config: LlmConfig): string | null {
  const ocrAvailability = getOcrAvailabilityFromConfig(config)
  return ocrAvailability.config
    ? null
    : (ocrAvailability.message ?? "请先完成 OCR 配置后再生成时间线。")
}

const TIMELINE_EXTRACT_SYSTEM = `你是法律助理，负责从文档 OCR 文本中提取时间节点。
规则：
1. 只提取文档中明确出现的日期和事件，不推断、不捏造
2. 日期格式：优先 YYYY-MM-DD，无日只写 YYYY-MM，无月只写 YYYY，完全无日期写 unknown
3. 每条事件必须包含关键主体、动作；金额、合同号等关键数字原文保留
4. 同一文档内多个事件分开输出
5. 必须调用 submit_timeline_events 工具返回结果，不输出任何其他文本`

export const TIMELINE_SUPPORTED_EXTENSIONS = new Set(["pdf", "docx", "xlsx", "txt", "md"])

const SUBMIT_EVENTS_TOOL: ToolDefinition = {
  type: "function",
  function: {
    name: "submit_timeline_events",
    description: "提交从文档中提取的时间事件列表",
    parameters: {
      type: "object",
      properties: {
        events: {
          type: "array",
          items: {
            type: "object",
            properties: {
              date: { type: "string" },
              event: { type: "string" },
              source: { type: "string" },
            },
            required: ["date", "event", "source"],
          },
        },
      },
      required: ["events"],
    },
  },
}

interface TimelineFileEntry {
  absolutePath: string
  relativePath: string
}

function getFileExtension(filePath: string) {
  const normalized = normalizePath(filePath)
  const fileName = normalized.split("/").pop() ?? normalized
  const lastDot = fileName.lastIndexOf(".")
  return lastDot >= 0 ? fileName.slice(lastDot + 1).toLowerCase() : ""
}

function flattenFileTree(nodes: FileNode[]): FileNode[] {
  const output: FileNode[] = []

  for (const node of nodes) {
    output.push(node)
    if (node.children?.length) {
      output.push(...flattenFileTree(node.children))
    }
  }

  return output
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException("Timeline generation cancelled", "AbortError")
  }
}

function asString(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

function normalizeDateSegment(value: string | number | undefined) {
  const normalized = typeof value === "number" ? String(value) : (value ?? "").trim()
  if (!normalized) {
    return ""
  }

  const numeric = Number.parseInt(normalized, 10)
  if (!Number.isFinite(numeric)) {
    return ""
  }

  return String(numeric).padStart(2, "0")
}

function normalizeTimelineDate(input: string) {
  const trimmed = input.trim()
  if (!trimmed) {
    return "unknown"
  }

  if (/^unknown$/i.test(trimmed)) {
    return "unknown"
  }

  const isoDay = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (isoDay) {
    return `${isoDay[1]}-${normalizeDateSegment(isoDay[2])}-${normalizeDateSegment(isoDay[3])}`
  }

  const isoMonth = trimmed.match(/^(\d{4})-(\d{1,2})$/)
  if (isoMonth) {
    return `${isoMonth[1]}-${normalizeDateSegment(isoMonth[2])}`
  }

  const slashDay = trimmed.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/)
  if (slashDay) {
    return `${slashDay[1]}-${normalizeDateSegment(slashDay[2])}-${normalizeDateSegment(slashDay[3])}`
  }

  const slashMonth = trimmed.match(/^(\d{4})\/(\d{1,2})$/)
  if (slashMonth) {
    return `${slashMonth[1]}-${normalizeDateSegment(slashMonth[2])}`
  }

  const zhDay = trimmed.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日$/)
  if (zhDay) {
    return `${zhDay[1]}-${normalizeDateSegment(zhDay[2])}-${normalizeDateSegment(zhDay[3])}`
  }

  const zhMonth = trimmed.match(/^(\d{4})年(\d{1,2})月$/)
  if (zhMonth) {
    return `${zhMonth[1]}-${normalizeDateSegment(zhMonth[2])}`
  }

  if (/^\d{4}$/.test(trimmed)) {
    return trimmed
  }

  return "unknown"
}

function buildDocumentMessages(ocrText: string, relativeFilePath: string): ChatMessage[] {
  const excerpt = ocrText.trim().slice(0, 1500)

  return [
    { role: "system", content: TIMELINE_EXTRACT_SYSTEM },
    {
      role: "user",
      content: [
        `当前文档：${relativeFilePath}`,
        "请从以下 OCR 文本中提取时间事件。",
        `返回的每条事件 source 必须严格填写为：${relativeFilePath}`,
        "如果没有明确时间事件，也必须调用 submit_timeline_events 并返回 events: []。",
        "",
        "[OCR 文本]",
        excerpt || "（无可读文本）",
      ].join("\n"),
    },
  ]
}

function parseTimelineToolPayload(toolCalls: ToolCallRequest[], relativeFilePath: string): TimelineEvent[] {
  const toolCall = toolCalls.find((call) => call.function.name === SUBMIT_EVENTS_TOOL.function.name)
  if (!toolCall) {
    return []
  }

  let payload: Record<string, unknown>

  try {
    payload = JSON.parse(toolCall.function.arguments) as Record<string, unknown>
  } catch {
    return []
  }

  const events = Array.isArray(payload.events) ? payload.events : []

  return events
    .map((item) => {
      const record = (item ?? {}) as Record<string, unknown>
      const event = asString(record.event)
      if (!event) {
        return null
      }

      const source = normalizePath(asString(record.source) || relativeFilePath).replace(/^\/+/, "")
      const normalizedPath = normalizePath(relativeFilePath).replace(/^\/+/, "")

      return {
        date: normalizeTimelineDate(asString(record.date)),
        event,
        source: source === normalizedPath ? source : normalizedPath,
      } satisfies TimelineEvent
    })
    .filter((event): event is TimelineEvent => Boolean(event))
}

async function extractEventsFromDocument(
  ocrText: string,
  relativeFilePath: string,
  config: LlmConfig,
  signal?: AbortSignal,
): Promise<TimelineEvent[]> {
  const excerpt = ocrText.trim().slice(0, 1500)
  if (!excerpt) {
    return []
  }

  let toolCalls: ToolCallRequest[] = []
  let streamError: Error | null = null

  await streamChat(
    config,
    buildDocumentMessages(excerpt, relativeFilePath),
    {
      onToken: () => {},
      onToolCalls: (calls) => {
        toolCalls = calls
      },
      onDone: () => {},
      onError: (error) => {
        streamError = error
      },
    },
    {
      signal,
      tools: [SUBMIT_EVENTS_TOOL],
      toolChoice: "required",
    },
  )

  if (streamError) {
    throw streamError
  }

  return parseTimelineToolPayload(toolCalls, relativeFilePath)
}

async function getOcrText(
  absoluteFilePath: string,
  casePath: string,
  config: LlmConfig,
  signal?: AbortSignal,
): Promise<string | null> {
  throwIfAborted(signal)

  const extension = getFileExtension(absoluteFilePath)

  if (extension === "txt" || extension === "md") {
    const directText = (await readFile(absoluteFilePath)).trim()
    return directText || null
  }

  if (!["pdf", "docx", "xlsx"].includes(extension)) {
    return null
  }

  const cached = await readGlobalOcrCache(casePath, absoluteFilePath)
  if (cached) {
    return cached
  }

  const ocrConfig = getOcrAvailabilityFromConfig(config).config
  const result = await readDocumentAsMarkdown(absoluteFilePath, ocrConfig)
  const markdown = result.markdown.trim() || "（OCR 未提取到可读文本）"
  const cachePath = buildGlobalOcrCachePath(casePath, absoluteFilePath)

  await createDirectory(dirname(cachePath)).catch(() => {})
  await writeGlobalOcrCache(casePath, absoluteFilePath, markdown)

  return markdown
}

function parseYearLabel(label: string) {
  const matched = label.trim().match(/^(\d{4})年$/)
  return matched?.[1] ?? null
}

function parseMonthLabel(label: string) {
  const matched = label.trim().match(/^(\d{1,2})月$/)
  return matched?.[1] ?? null
}

function parseDayLabel(label: string) {
  const matched = label.trim().match(/^(?:(\d{1,2})月)?(\d{1,2})日$/)
  return {
    month: matched?.[1] ?? null,
    day: matched?.[2] ?? null,
  }
}

function parseExistingTimeline(markdown: string): TimelineEvent[] {
  const parsed = parseTimelineMarkdown(markdown)
  const events: TimelineEvent[] = []

  for (const yearNode of parsed.roots) {
    const year = parseYearLabel(yearNode.label)
    if (!year) {
      continue
    }

    yearNode.events.forEach((event) => {
      events.push({ date: year, event, source: "" })
    })

    for (const monthNode of yearNode.children) {
      const month = parseMonthLabel(monthNode.label)
      if (!month) {
        continue
      }

      const monthDate = `${year}-${normalizeDateSegment(month)}`
      monthNode.events.forEach((event) => {
        events.push({ date: monthDate, event, source: "" })
      })

      for (const dayNode of monthNode.children) {
        const parsedDay = parseDayLabel(dayNode.label)
        if (!parsedDay.day) {
          continue
        }

        const dayDate = `${year}-${normalizeDateSegment(parsedDay.month ?? month)}-${normalizeDateSegment(parsedDay.day)}`
        dayNode.events.forEach((event) => {
          events.push({ date: dayDate, event, source: "" })
        })
      }
    }
  }

  parsed.unknown.forEach((event) => {
    events.push({ date: "unknown", event, source: "" })
  })

  return events
}

function renderTimelineEventContent(event: TimelineEvent) {
  const [firstLine = "", ...restLines] = event.event.trim().split(/\r?\n/)
  const normalizedSource = event.source.trim()
  const renderedFirstLine =
    normalizedSource && !firstLine.includes("（依据：")
      ? `${firstLine}（依据：${normalizedSource}）`
      : firstLine

  return [renderedFirstLine, ...restLines].filter((line, index) => index === 0 || line.length > 0).join("\n")
}

function createEventDedupKey(event: TimelineEvent) {
  return `${event.date}::${renderTimelineEventContent(event).replace(/\r/g, "").trim()}`
}

function parseSortableDate(date: string) {
  if (date === "unknown") {
    return null
  }

  const exact = date.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (exact) {
    return {
      year: Number.parseInt(exact[1], 10),
      month: Number.parseInt(exact[2], 10),
      day: Number.parseInt(exact[3], 10),
      precision: 2,
    }
  }

  const monthOnly = date.match(/^(\d{4})-(\d{2})$/)
  if (monthOnly) {
    return {
      year: Number.parseInt(monthOnly[1], 10),
      month: Number.parseInt(monthOnly[2], 10),
      day: 0,
      precision: 1,
    }
  }

  const yearOnly = date.match(/^(\d{4})$/)
  if (yearOnly) {
    return {
      year: Number.parseInt(yearOnly[1], 10),
      month: 0,
      day: 0,
      precision: 0,
    }
  }

  return null
}

function compareTimelineEvents(left: TimelineEvent, right: TimelineEvent) {
  const leftDate = parseSortableDate(left.date)
  const rightDate = parseSortableDate(right.date)

  if (!leftDate && !rightDate) {
    return renderTimelineEventContent(left).localeCompare(renderTimelineEventContent(right), "zh-CN")
  }

  if (!leftDate) {
    return 1
  }

  if (!rightDate) {
    return -1
  }

  if (leftDate.year !== rightDate.year) {
    return leftDate.year - rightDate.year
  }

  if (leftDate.month !== rightDate.month) {
    return leftDate.month - rightDate.month
  }

  if (leftDate.day !== rightDate.day) {
    return leftDate.day - rightDate.day
  }

  if (leftDate.precision !== rightDate.precision) {
    return leftDate.precision - rightDate.precision
  }

  return renderTimelineEventContent(left).localeCompare(renderTimelineEventContent(right), "zh-CN")
}

function serializeEventLines(content: string) {
  const [firstLine = "", ...restLines] = content.split(/\r?\n/)
  return [
    `- ${firstLine}`,
    ...restLines.map((line) => {
      if (!line) {
        return ""
      }

      if (/^\s/.test(line)) {
        return line
      }

      return `  ${line}`
    }),
  ]
}

function serializeTimelineMarkdown(events: TimelineEvent[]) {
  type MonthBucket = { monthEvents: string[]; days: Map<string, string[]> }
  type YearBucket = { yearEvents: string[]; months: Map<string, MonthBucket> }

  const years = new Map<string, YearBucket>()
  const unknownEvents: string[] = []

  for (const event of events) {
    const rendered = renderTimelineEventContent(event)

    if (event.date === "unknown") {
      unknownEvents.push(rendered)
      continue
    }

    const exact = event.date.match(/^(\d{4})-(\d{2})-(\d{2})$/)
    if (exact) {
      const [, year, month, day] = exact
      const yearBucket = years.get(year) ?? { yearEvents: [], months: new Map<string, MonthBucket>() }
      const monthBucket = yearBucket.months.get(month) ?? { monthEvents: [], days: new Map<string, string[]>() }
      const dayEvents = monthBucket.days.get(day) ?? []
      dayEvents.push(rendered)
      monthBucket.days.set(day, dayEvents)
      yearBucket.months.set(month, monthBucket)
      years.set(year, yearBucket)
      continue
    }

    const monthOnly = event.date.match(/^(\d{4})-(\d{2})$/)
    if (monthOnly) {
      const [, year, month] = monthOnly
      const yearBucket = years.get(year) ?? { yearEvents: [], months: new Map<string, MonthBucket>() }
      const monthBucket = yearBucket.months.get(month) ?? { monthEvents: [], days: new Map<string, string[]>() }
      monthBucket.monthEvents.push(rendered)
      yearBucket.months.set(month, monthBucket)
      years.set(year, yearBucket)
      continue
    }

    const yearOnly = event.date.match(/^(\d{4})$/)
    if (yearOnly) {
      const year = yearOnly[1]
      const yearBucket = years.get(year) ?? { yearEvents: [], months: new Map<string, MonthBucket>() }
      yearBucket.yearEvents.push(rendered)
      years.set(year, yearBucket)
      continue
    }

    unknownEvents.push(rendered)
  }

  const sections: string[] = []
  const yearEntries = [...years.entries()].sort((left, right) => left[0].localeCompare(right[0], "zh-CN"))

  for (const [year, yearBucket] of yearEntries) {
    const lines: string[] = [`# ${year}年`]

    if (yearBucket.yearEvents.length > 0) {
      lines.push("")
      yearBucket.yearEvents.forEach((event) => {
        lines.push(...serializeEventLines(event))
      })
    }

    const monthEntries = [...yearBucket.months.entries()].sort((left, right) => left[0].localeCompare(right[0], "zh-CN"))

    for (const [month, monthBucket] of monthEntries) {
      lines.push("")
      lines.push(`## ${Number.parseInt(month, 10)}月`)

      if (monthBucket.monthEvents.length > 0) {
        lines.push("")
        monthBucket.monthEvents.forEach((event) => {
          lines.push(...serializeEventLines(event))
        })
      }

      const dayEntries = [...monthBucket.days.entries()].sort((left, right) => left[0].localeCompare(right[0], "zh-CN"))
      for (const [day, dayEvents] of dayEntries) {
        lines.push("")
        lines.push(`### ${Number.parseInt(month, 10)}月${Number.parseInt(day, 10)}日`)
        lines.push("")
        dayEvents.forEach((event) => {
          lines.push(...serializeEventLines(event))
        })
      }
    }

    sections.push(lines.join("\n").replace(/\n{3,}/g, "\n\n").trim())
  }

  if (unknownEvents.length > 0) {
    sections.push(
      [
        "# 日期不明",
        "",
        ...unknownEvents.flatMap((event) => serializeEventLines(event)),
      ].join("\n"),
    )
  }

  return sections.join("\n\n").trim()
}

async function collectTimelineFiles(targetDirectory: string, casePath: string): Promise<TimelineFileEntry[]> {
  const nodes = flattenFileTree(await listDirectory(targetDirectory))

  return nodes
    .filter((node) => !node.is_dir)
    .map((node) => {
      const nextRelativePath = relativePath(casePath, node.path)
      return nextRelativePath
        ? {
            absolutePath: node.path,
            relativePath: normalizePath(nextRelativePath).replace(/^\/+/, ""),
          }
        : null
    })
    .filter((entry): entry is TimelineFileEntry => Boolean(entry))
    .filter((entry) => !entry.relativePath.startsWith(".zhenguo/"))
    .filter((entry) => TIMELINE_SUPPORTED_EXTENSIONS.has(getFileExtension(entry.absolutePath)))
    .sort((left, right) => left.relativePath.localeCompare(right.relativePath, "zh-CN"))
}

export async function generateTimeline(params: {
  casePath: string
  targetDirectory: string
  targetFile?: string
  config: LlmConfig
  signal?: AbortSignal
  onProgress: (progress: TimelineGenerationProgress) => void
}): Promise<void> {
  const { casePath, targetDirectory, targetFile, config, signal, onProgress } = params

  const reportProgress = (progress: TimelineGenerationProgress) => {
    onProgress(progress)
  }

  try {
    reportProgress({
      totalFiles: 0,
      processedFiles: 0,
      currentFile: "",
      extractedEvents: 0,
      status: "scanning",
    })

    const files: TimelineFileEntry[] = targetFile
      ? (() => {
          const abs = targetFile
          const rel = normalizePath(relativePath(casePath, abs) ?? abs).replace(/^\/+/, "")
          return TIMELINE_SUPPORTED_EXTENSIONS.has(getFileExtension(abs))
            ? [{ absolutePath: abs, relativePath: rel }]
            : []
        })()
      : await collectTimelineFiles(targetDirectory, casePath)

    reportProgress({
      totalFiles: files.length,
      processedFiles: 0,
      currentFile: files[0]?.relativePath ?? "",
      extractedEvents: 0,
      status: "extracting",
    })

    throwIfAborted(signal)

    let processedFiles = 0
    let extractedCount = 0
    let nextIndex = 0
    let writeChain = Promise.resolve()

    const runWorker = async () => {
      while (nextIndex < files.length) {
        let file: TimelineFileEntry | undefined
        let countAsProcessed = false

        try {
          throwIfAborted(signal)

          file = files[nextIndex]
          nextIndex += 1

          if (!file) {
            continue
          }

          const ocrText = await getOcrText(file.absolutePath, casePath, config, signal)
          throwIfAborted(signal)

          let events: TimelineEvent[] = []
          if (ocrText) {
            events = await extractEventsFromDocument(
              ocrText,
              file.relativePath,
              config,
              signal,
            )
          }

          const capturedEvents = [...events]
          const capturedRelPath = file.relativePath

          writeChain = writeChain.then(async () => {
            if (capturedEvents.length > 0) {
              const existingTimeline = await readTimeline(casePath)
              const merged = [...parseExistingTimeline(existingTimeline), ...capturedEvents]
              const deduped = Array.from(
                new Map(merged.map((event) => [createEventDedupKey(event), event])).values(),
              ).sort(compareTimelineEvents)

              await writeTimeline(casePath, serializeTimelineMarkdown(deduped))
            }

            await upsertTimelineRecord(casePath, {
              relativePath: capturedRelPath,
              processedAt: new Date().toISOString(),
              eventsExtracted: capturedEvents.length,
            })
          })

          if (capturedEvents.length > 0) {
            extractedCount += capturedEvents.length
          }

          countAsProcessed = true
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") {
            return
          }

          if (file) {
            console.warn(
              `[timeline] failed to extract events from ${file.relativePath}:`,
              error instanceof Error ? error.message : String(error),
            )
            countAsProcessed = true
          }
        } finally {
          if (file && countAsProcessed) {
            processedFiles += 1
            reportProgress({
              totalFiles: files.length,
              processedFiles,
              currentFile: file.relativePath,
              extractedEvents: extractedCount,
              status: "extracting",
            })
          }
        }
      }
    }

    const workers = Array.from({ length: Math.min(3, files.length || 1) }, () => runWorker())
    await Promise.all(workers)
    await writeChain

    if (signal?.aborted) {
      return
    }

    reportProgress({
      totalFiles: files.length,
      processedFiles,
      currentFile: "",
      extractedEvents: extractedCount,
      status: "done",
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return
    }

    const message = error instanceof Error ? error.message : String(error)
    reportProgress({
      totalFiles: 0,
      processedFiles: 0,
      currentFile: "",
      extractedEvents: 0,
      status: "error",
      error: message,
    })
    throw error
  }
}
