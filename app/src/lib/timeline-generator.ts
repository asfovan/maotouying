import {
  getFileFingerprint,
  listDirectory,
  readFile,
  type FileFingerprint,
} from "@/commands/fs"
import { createAppError } from "@/lib/app-error"
import { getOcrAvailabilityFromConfig } from "@/hooks/use-llm-config-for-ocr"
import { readCaseDocumentText } from "@/lib/document-text"
import {
  streamChat,
  type ChatMessage,
  type ToolCallRequest,
  type ToolDefinition,
} from "@/lib/llm-client"
import { isOcrConflictErrorMessage } from "@/lib/ocr-cache"
import { mergeGeneratedTimelineEvents } from "@/lib/timeline-events-persistence"
import { upsertTimelineRecord } from "@/lib/timeline-index"
import { normalizePath, relativePath } from "@/lib/path-utils"
import type { LlmConfig } from "@/stores/app-store"
import type { FileNode } from "@/types/case"

interface ExtractedTimelineEvent {
  date: string
  event: string
  source: string
  sourceLocation: string
  excerpt: string
}

export interface TimelineTextChunk {
  index: number
  start: number
  end: number
  text: string
}

export interface TimelineGenerationProgress {
  totalFiles: number
  processedFiles: number
  currentFile: string
  extractedEvents: number
  status: "scanning" | "extracting" | "done" | "error"
  error?: string
}

const TIMELINE_EXTRACT_SYSTEM = `你是法律助理，负责从文档 OCR 文本中提取时间节点。
规则：
1. 只提取文档中明确出现的日期和事件，不推断、不捏造
2. 日期格式：优先 YYYY-MM-DD，无日只写 YYYY-MM，无月只写 YYYY，完全无日期写 unknown
3. 每条事件必须包含关键主体、动作；金额、合同号等关键数字原文保留
4. 同一文档内多个事件分开输出
5. excerpt 必须逐字引用当前文本块中支持该事件的短句，不得改写
6. 必须调用 submit_timeline_events 工具返回结果，不输出任何其他文本`

const TIMELINE_CHUNK_CHARS = 12_000
const TIMELINE_CHUNK_OVERLAP_CHARS = 800
const TIMELINE_MAX_TEXT_CHARS = 480_000
const TIMELINE_EXTRACTOR_VERSION = "maotouying-timeline-2026-07-13"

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
              excerpt: { type: "string" },
            },
            required: ["date", "event", "source", "excerpt"],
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

function fingerprintsEqual(left: FileFingerprint, right: FileFingerprint): boolean {
  return (
    left.sizeBytes === right.sizeBytes
    && left.modifiedNs === right.modifiedNs
    && left.sha256 === right.sha256
  )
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

export function buildTimelineTextChunks(ocrText: string): TimelineTextChunk[] {
  const normalized = ocrText.trim()
  if (!normalized) {
    return []
  }
  if (normalized.length > TIMELINE_MAX_TEXT_CHARS) {
    throw createAppError(
      "INPUT_TOO_HEAVY",
      `时间线单文件正文约 ${normalized.length.toLocaleString()} 字符，超过 ${TIMELINE_MAX_TEXT_CHARS.toLocaleString()} 字符安全上限。`,
      { hint: "请先拆分文档后重试；系统不会静默截断正文。" },
    )
  }

  const chunks: TimelineTextChunk[] = []
  const step = TIMELINE_CHUNK_CHARS - TIMELINE_CHUNK_OVERLAP_CHARS
  for (let start = 0; start < normalized.length; start += step) {
    const end = Math.min(normalized.length, start + TIMELINE_CHUNK_CHARS)
    chunks.push({
      index: chunks.length,
      start,
      end,
      text: normalized.slice(start, end),
    })
    if (end >= normalized.length) {
      break
    }
  }
  return chunks
}

function buildDocumentMessages(
  chunk: TimelineTextChunk,
  totalChunks: number,
  relativeFilePath: string,
): ChatMessage[] {
  return [
    { role: "system", content: TIMELINE_EXTRACT_SYSTEM },
    {
      role: "user",
      content: [
        `当前文档：${relativeFilePath}`,
        `当前文本块：${chunk.index + 1}/${totalChunks}（字符 ${chunk.start}-${chunk.end}）`,
        "请从以下完整文本块中提取时间事件；不要假设块外内容。",
        `返回的每条事件 source 必须严格填写为：${relativeFilePath}`,
        "如果没有明确时间事件，也必须调用 submit_timeline_events 并返回 events: []。",
        "",
        "[OCR 文本]",
        chunk.text,
      ].join("\n"),
    },
  ]
}

function parseTimelineToolPayload(
  toolCalls: ToolCallRequest[],
  relativeFilePath: string,
  chunk: TimelineTextChunk,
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
      const excerpt = asString(record.excerpt).slice(0, 500)
      if (!event) {
        return null
      }

      const source = normalizePath(asString(record.source) || relativeFilePath).replace(/^\/+/, "")
      const normalizedPath = normalizePath(relativeFilePath).replace(/^\/+/, "")

      return {
        date: normalizeTimelineDate(asString(record.date)),
        event,
        source: source === normalizedPath ? source : normalizedPath,
        sourceLocation: `${normalizedPath}#chars=${chunk.start}-${chunk.end}`,
        excerpt,
      } satisfies ExtractedTimelineEvent
    })
    .filter((event): event is ExtractedTimelineEvent => Boolean(event))
    .slice(0, 200)
}

async function extractEventsFromChunk(
  chunk: TimelineTextChunk,
  totalChunks: number,
  relativeFilePath: string,
  config: LlmConfig,
  signal?: AbortSignal,
): Promise<ExtractedTimelineEvent[]> {
  let toolCalls: ToolCallRequest[] = []
  let streamError: Error | null = null

  await streamChat(
    config,
    buildDocumentMessages(chunk, totalChunks, relativeFilePath),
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

  return parseTimelineToolPayload(toolCalls, relativeFilePath, chunk)
}

async function extractEventsFromDocument(
  ocrText: string,
  relativeFilePath: string,
  config: LlmConfig,
  signal?: AbortSignal,
): Promise<ExtractedTimelineEvent[]> {
  const chunks = buildTimelineTextChunks(ocrText)
  const events: ExtractedTimelineEvent[] = []
  for (const chunk of chunks) {
    throwIfAborted(signal)
    events.push(
      ...await extractEventsFromChunk(
        chunk,
        chunks.length,
        relativeFilePath,
        config,
        signal,
      ),
    )
  }
  return events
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

  const ocrConfig = getOcrAvailabilityFromConfig(config).config

  const result = await readCaseDocumentText({
    casePath,
    absoluteFilePath,
    ocrConfig,
    owner: "timeline",
    emptyTextFallback: "（OCR 未提取到可读文本）",
    bumpDataVersion: true,
    ...(signal ? { signal } : {}),
  })
  return result.text.trim() || null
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

          const sourceFingerprint = await getFileFingerprint(file.absolutePath)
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
          const currentFingerprint = await getFileFingerprint(file.absolutePath)
          if (!fingerprintsEqual(sourceFingerprint, currentFingerprint)) {
            throw createAppError(
              "FILE_IO",
              "源文件在时间线提取期间发生变化，已放弃本次结果。",
              { hint: "请等待外部编辑或同步完成后重试。" },
            )
          }

          const capturedEvents = [...events]
          const capturedRelPath = file.relativePath
          const capturedFingerprint = currentFingerprint

          writeChain = writeChain.then(async () => {
            throwIfAborted(signal)

            if (capturedEvents.length > 0) {
              await mergeGeneratedTimelineEvents(casePath, capturedEvents)
            }

            await upsertTimelineRecord(casePath, {
              relativePath: capturedRelPath,
              processedAt: new Date().toISOString(),
              eventsExtracted: capturedEvents.length,
              sourceFingerprint: capturedFingerprint,
              extractorVersion: TIMELINE_EXTRACTOR_VERSION,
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

          if (isOcrConflictErrorMessage(error instanceof Error ? error.message : String(error))) {
            throw error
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
