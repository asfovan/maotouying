import {
  getFileFingerprint,
  readFile,
} from "@/commands/fs"
import PQueue from "p-queue"
import { createAppError, toAppError } from "@/lib/app-error"
import { getOcrAvailabilityFromConfig } from "@/hooks/use-llm-config-for-ocr"
import { readCaseDocumentText } from "@/lib/document-text"
import {
  streamChat,
  type ChatMessage,
  type ToolCallRequest,
  type ToolDefinition,
} from "@/lib/llm-client"
import { normalizeLlmAccessError } from "@/lib/llm-access"
import { isOcrConflictErrorMessage } from "@/lib/ocr-cache"
import {
  readTimelineEvents,
  removeGeneratedTimelineSource,
  replaceGeneratedTimelineEventsForSource,
} from "@/lib/timeline-events-persistence"
import {
  isTimelineRecordCurrent,
  readTimelineIndex,
  removeTimelineRecord,
  timelineFingerprintsEqual,
  upsertTimelineRecord,
} from "@/lib/timeline-index"
import {
  getTimelineFileExtension,
  TIMELINE_EXTRACTOR_VERSION,
} from "@/lib/timeline-config"
import { listTimelineWorkspaceFiles } from "@/lib/timeline-files"
import { normalizePath } from "@/lib/path-utils"
import {
  assertWorkflowRunPermit,
  type WorkflowRunPermit,
} from "@/lib/workflow-authorization"
import type { LlmConfig } from "@/stores/app-store"

export { TIMELINE_SUPPORTED_EXTENSIONS } from "@/lib/timeline-config"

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
  totalChunks?: number
  processedChunks?: number
  currentChunk?: number
  currentFileChunks?: number
  detail?: string
  status: "scanning" | "extracting" | "done" | "error"
  errorTitle?: string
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

type TimelineFileEntry = Awaited<ReturnType<typeof listTimelineWorkspaceFiles>>[number]

function throwIfAborted(signal?: AbortSignal, permit?: WorkflowRunPermit) {
  if (signal?.aborted) {
    throw new DOMException("Timeline generation cancelled", "AbortError")
  }
  if (permit) {
    assertWorkflowRunPermit(permit, "timeline")
  }
}

function isTimelineAbortError(error: unknown, signal?: AbortSignal): boolean {
  return Boolean(
    signal?.aborted
    || (error instanceof DOMException && error.name === "AbortError")
    || toAppError(error).code === "ABORTED",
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
  permit?: WorkflowRunPermit,
): Promise<ExtractedTimelineEvent[]> {
  throwIfAborted(signal, permit)
  let toolCalls: ToolCallRequest[] = []
  let streamError: Error | null = null
  let finishReason: "stop" | "tool_calls" | "length" | null = null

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
      onFinishReason: (reason) => {
        finishReason = reason
      },
    },
    {
      signal,
      tools: [SUBMIT_EVENTS_TOOL],
      toolChoice: "required",
    },
  )

  throwIfAborted(signal, permit)

  if (streamError) {
    throw streamError
  }
  if (finishReason === "length") {
    throw createAppError(
      "INPUT_TOO_HEAVY",
      "时间线提取结果达到模型输出上限，当前分块未写入，避免保存不完整事件。",
      { hint: "请缩小材料范围或改用输出上限更高的模型后重试。" },
    )
  }

  return parseTimelineToolPayload(toolCalls, relativeFilePath, chunk)
}

async function extractEventsFromDocument(
  ocrText: string,
  relativeFilePath: string,
  config: LlmConfig,
  chunkQueue: PQueue,
  onChunksReady: (totalChunks: number) => void,
  onChunkStarted: (chunk: TimelineTextChunk, totalChunks: number) => void,
  onChunkSettled: (chunk: TimelineTextChunk, totalChunks: number) => void,
  signal?: AbortSignal,
  permit?: WorkflowRunPermit,
): Promise<ExtractedTimelineEvent[]> {
  const chunks = buildTimelineTextChunks(ocrText)
  onChunksReady(chunks.length)

  const chunkTasks = chunks.map((chunk) => chunkQueue.add(
    async (): Promise<ExtractedTimelineEvent[]> => {
      throwIfAborted(signal, permit)
      onChunkStarted(chunk, chunks.length)
      let events: ExtractedTimelineEvent[] = []
      try {
        events = await extractEventsFromChunk(
          chunk,
          chunks.length,
          relativeFilePath,
          config,
          signal,
          permit,
        )
        return events
      } finally {
        onChunkSettled(chunk, chunks.length)
      }
    },
  ))
  const settled = await Promise.allSettled(chunkTasks)
  const failure = settled.find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  )
  if (failure) {
    throw failure.reason
  }

  return settled.flatMap((result) => (
    result.status === "fulfilled" ? result.value : []
  ))
}

async function getOcrText(
  absoluteFilePath: string,
  casePath: string,
  config: LlmConfig,
  onProgress?: (message: string) => void,
  signal?: AbortSignal,
  permit?: WorkflowRunPermit,
): Promise<string | null> {
  throwIfAborted(signal, permit)

  const extension = getTimelineFileExtension(absoluteFilePath)

  if (extension === "txt" || extension === "md") {
    const directText = (await readFile(absoluteFilePath)).trim()
    return directText || null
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
    onProgress: (progress) => onProgress?.(progress.message),
  })
  throwIfAborted(signal, permit)
  return result.text.trim() || null
}

export type TimelineGenerationMode = "generate" | "update" | "file"

export interface TimelineGenerationResult {
  sourceFiles: string[]
  extractedCount: number
  failedFiles: string[]
}

async function collectTimelineFiles(casePath: string): Promise<TimelineFileEntry[]> {
  return listTimelineWorkspaceFiles(casePath)
}

export async function generateTimeline(params: {
  casePath: string
  mode: TimelineGenerationMode
  targetFile?: string
  config: LlmConfig
  permit: WorkflowRunPermit
  signal?: AbortSignal
  onProgress: (progress: TimelineGenerationProgress) => void
}): Promise<TimelineGenerationResult> {
  const { casePath, mode, targetFile, config, permit, signal, onProgress } = params
  assertWorkflowRunPermit(permit, "timeline")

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

    const allFiles = await collectTimelineFiles(casePath)
    const index = await readTimelineIndex(casePath)
    const recordsByPath = new Map(index.processedFiles.map((record) => [record.relativePath, record]))
    const currentPaths = new Set(allFiles.map((file) => file.relativePath))

    const existingEvents = await readTimelineEvents(casePath)
    const persistedSources = new Set(existingEvents.flatMap((event) => (
      event.generatedSources?.map((source) => normalizePath(source.path).replace(/^\/+/, ""))
      ?? []
    )))
    for (const sourcePath of persistedSources) {
      if (sourcePath.startsWith("timeline/") && !currentPaths.has(sourcePath)) {
        await removeGeneratedTimelineSource(casePath, sourcePath, permit)
      }
    }

    for (const record of index.processedFiles) {
      if (!currentPaths.has(record.relativePath)) {
        await removeGeneratedTimelineSource(casePath, record.relativePath, permit)
        await removeTimelineRecord(casePath, record.relativePath)
      }
    }

    let files: TimelineFileEntry[]
    if (mode === "file") {
      const normalizedTarget = targetFile ? normalizePath(targetFile) : ""
      files = allFiles.filter((file) => normalizePath(file.absolutePath) === normalizedTarget)
    } else if (mode === "update") {
      files = allFiles.filter((file) => !isTimelineRecordCurrent(
        recordsByPath.get(file.relativePath),
        file.fingerprint,
        TIMELINE_EXTRACTOR_VERSION,
      ))
    } else {
      files = allFiles
    }

    if (mode === "file" && targetFile && files.length === 0) {
      throw createAppError("FILE_NOT_FOUND", "目标文件不在时间线文件目录中。")
    }

    reportProgress({
      totalFiles: files.length,
      processedFiles: 0,
      currentFile: files[0]?.relativePath ?? "",
      extractedEvents: 0,
      status: "extracting",
    })

    throwIfAborted(signal, permit)

    let processedFiles = 0
    let extractedCount = 0
    let totalChunks = 0
    let processedChunks = 0
    let nextIndex = 0
    let writeChain = Promise.resolve()
    const processedSources: string[] = []
    const failedFiles: string[] = []
    const chunkQueue = new PQueue({ concurrency: 3 })

    const enqueueWrite = <T>(operation: () => Promise<T>): Promise<T> => {
      const result = writeChain.then(operation)
      writeChain = result.then(() => undefined, () => undefined)
      return result
    }

    const reportExtractionProgress = (next: Partial<TimelineGenerationProgress> = {}) => {
      reportProgress({
        totalFiles: files.length,
        processedFiles,
        currentFile: "",
        extractedEvents: extractedCount,
        totalChunks,
        processedChunks,
        status: "extracting",
        ...next,
      })
    }

    const runWorker = async () => {
      while (nextIndex < files.length) {
        let file: TimelineFileEntry | undefined
        let countAsProcessed = false
        let attemptedFingerprint: TimelineFileEntry["fingerprint"] | null = null

        try {
          throwIfAborted(signal, permit)

          file = files[nextIndex]
          nextIndex += 1

          if (!file) {
            continue
          }

          const sourceFingerprint = file.fingerprint
          attemptedFingerprint = sourceFingerprint
          reportExtractionProgress({
            currentFile: file.relativePath,
            detail: "正在读取时间线文件...",
          })
          const ocrText = await getOcrText(
            file.absolutePath,
            casePath,
            config,
            (message) => reportExtractionProgress({
              currentFile: file!.relativePath,
              detail: message,
              currentChunk: undefined,
              currentFileChunks: undefined,
            }),
            signal,
            permit,
          )
          throwIfAborted(signal, permit)

          let events: ExtractedTimelineEvent[] = []
          if (ocrText) {
            events = await extractEventsFromDocument(
              ocrText,
              file.relativePath,
              config,
              chunkQueue,
              (fileChunks) => {
                totalChunks += fileChunks
                reportExtractionProgress({
                  currentFile: file!.relativePath,
                  currentFileChunks: fileChunks,
                  detail: undefined,
                })
              },
              (chunk, fileChunks) => reportExtractionProgress({
                currentFile: file!.relativePath,
                currentChunk: chunk.index + 1,
                currentFileChunks: fileChunks,
                detail: undefined,
              }),
              (chunk, fileChunks) => {
                processedChunks += 1
                reportExtractionProgress({
                  currentFile: file!.relativePath,
                  currentChunk: chunk.index + 1,
                  currentFileChunks: fileChunks,
                  detail: undefined,
                })
              },
              signal,
              permit,
            )
          }
          throwIfAborted(signal, permit)
          const currentFingerprint = await getFileFingerprint(file.absolutePath)
          throwIfAborted(signal, permit)
          if (!timelineFingerprintsEqual(sourceFingerprint, currentFingerprint)) {
            throw createAppError(
              "FILE_IO",
              "源文件在时间线提取期间发生变化，已放弃本次结果。",
              { hint: "请等待外部编辑或同步完成后重试。" },
            )
          }

          const capturedEvents = [...events]
          const capturedRelPath = file.relativePath
          const capturedFingerprint = currentFingerprint

          await enqueueWrite(async () => {
            throwIfAborted(signal, permit)

            await replaceGeneratedTimelineEventsForSource(
              casePath,
              capturedRelPath,
              capturedEvents,
              permit,
            )

            const attemptedAt = new Date().toISOString()
            await upsertTimelineRecord(casePath, {
              relativePath: capturedRelPath,
              processedAt: attemptedAt,
              eventsExtracted: capturedEvents.length,
              sourceFingerprint: capturedFingerprint,
              extractorVersion: TIMELINE_EXTRACTOR_VERSION,
              status: "success",
              attemptedAt,
            })
          })

          throwIfAborted(signal, permit)

          if (capturedEvents.length > 0) {
            extractedCount += capturedEvents.length
          }

          processedSources.push(file.relativePath)
          countAsProcessed = true
        } catch (error) {
          if (isTimelineAbortError(error, signal)) {
            throw error
          }

          const accessError = normalizeLlmAccessError(error)
          if (accessError) {
            throw accessError
          }

          if (file) {
            const message = error instanceof Error ? error.message : String(error)
            console.warn(
              `[timeline] failed to extract events from ${file.relativePath}:`,
              message,
            )
            failedFiles.push(file.relativePath)
            const previous = recordsByPath.get(file.relativePath)
            const attemptedAt = new Date().toISOString()
            await enqueueWrite(() => {
              throwIfAborted(signal, permit)
              return upsertTimelineRecord(casePath, {
                relativePath: file!.relativePath,
                processedAt: previous?.processedAt ?? attemptedAt,
                eventsExtracted: previous?.eventsExtracted ?? 0,
                sourceFingerprint: attemptedFingerprint ?? previous?.sourceFingerprint ?? null,
                extractorVersion: TIMELINE_EXTRACTOR_VERSION,
                status: "failed",
                attemptedAt,
                error: message,
              })
            })
            countAsProcessed = true
          }

          if (isOcrConflictErrorMessage(error instanceof Error ? error.message : String(error))) {
            throw error
          }
        } finally {
          if (file && countAsProcessed) {
            processedFiles += 1
            reportExtractionProgress({
              currentFile: file.relativePath,
              detail: undefined,
            })
          }
        }
      }
    }

    const workers = Array.from({ length: Math.min(3, files.length || 1) }, () => runWorker())
    const workerResults = await Promise.allSettled(workers)
    const workerFailure = workerResults.find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    )
    if (workerFailure) {
      await writeChain.catch(() => {})
      throw workerFailure.reason
    }
    await writeChain

    throwIfAborted(signal, permit)

    reportProgress({
      totalFiles: files.length,
      processedFiles,
      currentFile: "",
      extractedEvents: extractedCount,
      totalChunks,
      processedChunks,
      status: "done",
    })
    return {
      sourceFiles: processedSources,
      extractedCount,
      failedFiles,
    }
  } catch (error) {
    if (isTimelineAbortError(error, signal)) {
      throw error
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
