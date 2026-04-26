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
import { mergeGeneratedTimelineEvents } from "@/lib/timeline-events-persistence"
import { upsertTimelineRecord } from "@/lib/timeline-index"
import { dirname, normalizePath, relativePath } from "@/lib/path-utils"
import type { LlmConfig } from "@/stores/app-store"
import type { FileNode } from "@/types/case"

interface ExtractedTimelineEvent {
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

function parseTimelineToolPayload(
  toolCalls: ToolCallRequest[],
  relativeFilePath: string,
): ExtractedTimelineEvent[] {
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
      } satisfies ExtractedTimelineEvent
    })
    .filter((event): event is ExtractedTimelineEvent => Boolean(event))
}

async function extractEventsFromDocument(
  ocrText: string,
  relativeFilePath: string,
  config: LlmConfig,
  signal?: AbortSignal,
): Promise<ExtractedTimelineEvent[]> {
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

          let events: ExtractedTimelineEvent[] = []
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
            throwIfAborted(signal)

            if (capturedEvents.length > 0) {
              await mergeGeneratedTimelineEvents(casePath, capturedEvents)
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
