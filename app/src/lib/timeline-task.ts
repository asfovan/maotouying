import { listDirectory } from "@/commands/fs"
import { createAppError } from "@/lib/app-error"
import { assertWithinCase } from "@/lib/ai-tools/shared/case-paths"
import { throwIfAborted } from "@/lib/ai-tools/shared/common"
import { isOcrConflictErrorMessage } from "@/lib/ocr-cache"
import { dirname, getFileName, normalizePath, relativePath } from "@/lib/path-utils"
import {
  generateTimeline,
  TIMELINE_SUPPORTED_EXTENSIONS,
  type TimelineGenerationProgress,
} from "@/lib/timeline-generator"
import { readTimelineEvents } from "@/lib/timeline-events-persistence"
import { validateChatLlmConfig } from "@/lib/llm-config"
import { useAppStore, type LlmConfig } from "@/stores/app-store"
import { useBackgroundTaskStore } from "@/stores/background-task-store"
import { useTimelineEventsStore } from "@/stores/timeline-events-store"
import type { FileNode } from "@/types/case"
import type { TimelineEvent } from "@/types/timeline"

export type TimelineExtractionScope = "file" | "directory" | "case"

export interface TimelineExtractionTaskInput {
  scope: TimelineExtractionScope
  path?: string
}

export interface TimelineExtractionTaskResult {
  taskId: string
  status: "completed" | "failed"
  extractedCount: number
  mergedCount: number
  timeRange: { earliest: string; latest: string } | null
  sampleEvents: TimelineEvent[]
  sourceFiles: string[]
  durationMs: number
  error?: { code: string; message: string }
}

interface TimelineFileEntry {
  absolutePath: string
  relativePath: string
}

function getDuration(startedAt: number) {
  return Math.max(0, Date.now() - startedAt)
}

function getExtension(filePath: string) {
  const name = getFileName(filePath)
  const dotIndex = name.lastIndexOf(".")
  return dotIndex >= 0 ? name.slice(dotIndex + 1).toLowerCase() : ""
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

async function collectSourceFiles(targetDirectory: string, casePath: string): Promise<TimelineFileEntry[]> {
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
    .filter((entry) => TIMELINE_SUPPORTED_EXTENSIONS.has(getExtension(entry.absolutePath)))
    .sort((left, right) => left.relativePath.localeCompare(right.relativePath, "zh-CN"))
}

function sortEvents(events: TimelineEvent[]) {
  return [...events].sort((left, right) => left.date.localeCompare(right.date))
}

function computeTimeRange(events: TimelineEvent[]): TimelineExtractionTaskResult["timeRange"] {
  const knownDates = events
    .map((event) => event.date)
    .filter((date) => date && date !== "unknown")
    .sort((left, right) => left.localeCompare(right))

  if (knownDates.length === 0) {
    return null
  }

  return {
    earliest: knownDates[0],
    latest: knownDates[knownDates.length - 1],
  }
}

function getCasePathForTask(casePath?: string) {
  if (casePath) {
    return casePath
  }

  const currentCase = useAppStore.getState().currentCase
  if (!currentCase) {
    throw createAppError("MISSING_CONFIG", "未打开案件。")
  }

  return currentCase.path
}

function classifyTaskError(message: string): string {
  if (message === "aborted" || message.includes("cancelled") || message.includes("canceled")) {
    return "ABORTED"
  }
  if (message.includes("路径越权")) {
    return "PATH_OUT_OF_CASE"
  }
  if (message.includes("路径不存在")) {
    return "PATH_NOT_FOUND"
  }
  if (message.includes("UNSUPPORTED_SCOPE_PATH_COMBINATION")) {
    return "UNSUPPORTED_SCOPE_PATH_COMBINATION"
  }
  if (isOcrConflictErrorMessage(message)) {
    return "OCR_CONFLICT"
  }
  return "LLM_FAILURE"
}

function progressRatio(progress: TimelineGenerationProgress) {
  if (progress.status === "done") {
    return 1
  }
  if (progress.status === "error") {
    return Math.max(0.05, progress.totalFiles > 0 ? progress.processedFiles / progress.totalFiles : 0.05)
  }
  if (progress.status === "scanning") {
    return 0.05
  }
  if (progress.totalFiles <= 0) {
    return 0.1
  }
  return Math.min(0.95, 0.1 + 0.85 * (progress.processedFiles / progress.totalFiles))
}

function progressMessage(progress: TimelineGenerationProgress) {
  if (progress.status === "scanning") {
    return "正在扫描可提取时间线的材料..."
  }
  if (progress.status === "done") {
    return `时间线提取完成：处理 ${progress.processedFiles} 个文件，提取 ${progress.extractedEvents} 条事件`
  }
  if (progress.status === "error") {
    return progress.error ? `时间线提取失败：${progress.error}` : "时间线提取失败"
  }
  if (progress.totalFiles > 0) {
    return `正在提取时间事件：已处理 ${progress.processedFiles}/${progress.totalFiles} 个文件，已提取 ${progress.extractedEvents} 条`
  }
  return "正在提取时间事件..."
}

async function refreshTimelineState(casePath: string) {
  const appStore = useAppStore.getState()
  appStore.bumpDataVersion()

  const timelineStore = useTimelineEventsStore.getState()
  if (timelineStore.casePath === casePath) {
    await timelineStore.reloadEvents()
  }
}

async function resolveTimelineTarget(input: TimelineExtractionTaskInput, casePath: string): Promise<{
  targetDirectory: string
  targetFile?: string
  sourceFiles: string[]
  sourceFilePath: string
}> {
  switch (input.scope) {
    case "case": {
      const files = await collectSourceFiles(casePath, casePath)
      return {
        targetDirectory: casePath,
        sourceFiles: files.map((file) => file.relativePath),
        sourceFilePath: casePath,
      }
    }
    case "directory": {
      if (!input.path?.trim()) {
        throw new Error("UNSUPPORTED_SCOPE_PATH_COMBINATION：scope=directory 时必须提供 path")
      }

      const targetDirectory = await assertWithinCase(input.path, casePath)
      const files = await collectSourceFiles(targetDirectory, casePath).catch((error) => {
        const detail = error instanceof Error ? error.message : String(error)
        throw new Error(`UNSUPPORTED_SCOPE_PATH_COMBINATION：scope=directory 时 path 必须指向目录。${detail}`)
      })

      return {
        targetDirectory,
        sourceFiles: files.map((file) => file.relativePath),
        sourceFilePath: targetDirectory,
      }
    }
    case "file": {
      if (!input.path?.trim()) {
        throw new Error("UNSUPPORTED_SCOPE_PATH_COMBINATION：scope=file 时必须提供 path")
      }

      const targetFile = await assertWithinCase(input.path, casePath)
      const extension = getExtension(targetFile)
      if (!TIMELINE_SUPPORTED_EXTENSIONS.has(extension)) {
        throw new Error(
          `UNSUPPORTED_SCOPE_PATH_COMBINATION：时间线提取暂不支持 .${extension || "unknown"} 文件`,
        )
      }

      const fileRelativePath = normalizePath(relativePath(casePath, targetFile) ?? targetFile)
        .replace(/^\/+/, "")

      return {
        targetDirectory: dirname(targetFile),
        targetFile,
        sourceFiles: [fileRelativePath],
        sourceFilePath: targetFile,
      }
    }
    default:
      throw new Error("UNSUPPORTED_SCOPE_PATH_COMBINATION：scope 只支持 file、directory、case")
  }
}

export async function runTimelineExtractionTask(
  input: TimelineExtractionTaskInput,
  ctx: {
    casePath?: string
    llmConfig?: LlmConfig
    abortSignal?: AbortSignal
    onAbortController?: (controller: AbortController) => void
    onProgress?: (progress: TimelineGenerationProgress) => void
  } = {},
): Promise<TimelineExtractionTaskResult> {
  const startedAt = Date.now()
  const taskId = `timeline-extraction-${startedAt}`
  const casePath = getCasePathForTask(ctx.casePath)
  const llmConfig = ctx.llmConfig ?? useAppStore.getState().llmConfig
  const controller = new AbortController()
  const abortFromParent = () => controller.abort()
  if (ctx.abortSignal?.aborted) {
    controller.abort()
  } else {
    ctx.abortSignal?.addEventListener("abort", abortFromParent, { once: true })
  }
  ctx.onAbortController?.(controller)

  const backgroundStore = useBackgroundTaskStore.getState()
  let sourceFilePath = casePath
  let sourceFiles: string[] = []

  const updateProgress = (progress: TimelineGenerationProgress) => {
    ctx.onProgress?.(progress)
    backgroundStore.updateTask(taskId, {
      progress: progressMessage(progress),
      progressRatio: progressRatio(progress),
    })
  }

  try {
    const configError = validateChatLlmConfig(llmConfig)
    if (configError) {
      throw createAppError("MISSING_CONFIG", configError)
    }

    throwIfAborted(controller.signal)
    const target = await resolveTimelineTarget(input, casePath)
    sourceFilePath = target.sourceFilePath
    sourceFiles = target.sourceFiles
    backgroundStore.addTask({
      id: taskId,
      taskType: "timeline",
      label: `时间线提取：${getFileName(sourceFilePath) || "当前案件"}`,
      sourceFilePath,
      startedAt,
      abort: () => controller.abort(),
      open: () => useAppStore.getState().setActiveView("timeline"),
    })

    const beforeEvents = await readTimelineEvents(casePath)

    await generateTimeline({
      casePath,
      targetDirectory: target.targetDirectory,
      targetFile: target.targetFile,
      config: llmConfig,
      signal: controller.signal,
      onProgress: updateProgress,
    })
    throwIfAborted(controller.signal)

    const afterEvents = sortEvents(await readTimelineEvents(casePath))
    await refreshTimelineState(casePath)

    backgroundStore.updateTask(taskId, {
      status: "done",
      progress: "时间线提取已完成",
      progressRatio: 1,
    })

    return {
      taskId,
      status: "completed",
      extractedCount: Math.max(0, afterEvents.length - beforeEvents.length),
      mergedCount: afterEvents.length,
      timeRange: computeTimeRange(afterEvents),
      sampleEvents: afterEvents.slice(0, 10),
      sourceFiles,
      durationMs: getDuration(startedAt),
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const code = classifyTaskError(message)

    backgroundStore.updateTask(taskId, {
      status: "error",
      error: message,
      progress: `时间线提取失败：${message}`,
    })

    return {
      taskId,
      status: "failed",
      extractedCount: 0,
      mergedCount: 0,
      timeRange: null,
      sampleEvents: [],
      sourceFiles,
      durationMs: getDuration(startedAt),
      error: { code, message },
    }
  } finally {
    ctx.abortSignal?.removeEventListener("abort", abortFromParent)
  }
}
