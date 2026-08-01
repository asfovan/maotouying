import { createAppError } from "@/lib/app-error"
import { assertWithinCase, refreshCaseFiles } from "@/lib/ai-tools/shared/case-paths"
import { throwIfAborted } from "@/lib/ai-tools/shared/common"
import { getTimelineFileExtension, isTimelineSupportedFile } from "@/lib/timeline-config"
import {
  ensureTimelineWorkspaceFile,
  getTimelineDirectoryPath,
} from "@/lib/timeline-files"
import {
  generateTimeline,
  type TimelineGenerationMode,
  type TimelineGenerationProgress,
} from "@/lib/timeline-generator"
import { readTimelineEvents } from "@/lib/timeline-events-persistence"
import { isOcrConflictErrorMessage } from "@/lib/ocr-cache"
import { getFileName, normalizePath } from "@/lib/path-utils"
import { validateChatLlmConfig } from "@/lib/llm-config"
import { useAppStore, type LlmConfig } from "@/stores/app-store"
import { useBackgroundTaskStore } from "@/stores/background-task-store"
import { useTimelineEventsStore } from "@/stores/timeline-events-store"
import {
  beginWorkflowRun,
  bindWorkflowRunPermitToAbortSignal,
  finishWorkflowRun,
  type WorkflowRunPermit,
} from "@/lib/workflow-authorization"
import type { TimelineEvent } from "@/types/timeline"

export type TimelineExtractionScope = "file" | "case"

export interface TimelineExtractionTaskInput {
  scope: TimelineExtractionScope
  path?: string
  mode?: Exclude<TimelineGenerationMode, "file">
}

export interface TimelineExtractionTaskResult {
  taskId: string
  status: "completed" | "failed"
  extractedCount: number
  mergedCount: number
  timeRange: { earliest: string; latest: string } | null
  sampleEvents: TimelineEvent[]
  sourceFiles: string[]
  failedFiles?: string[]
  durationMs: number
  error?: { code: string; message: string }
}

interface ResolvedTimelineTarget {
  mode: TimelineGenerationMode
  targetFile?: string
  sourceFilePath: string
  sourceFiles: string[]
}

function getDuration(startedAt: number) {
  return Math.max(0, Date.now() - startedAt)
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
  if (message.includes("PERMISSION_DENIED")) {
    return "TIMELINE_WRITE_DISABLED"
  }
  if (message.includes("MEMBERSHIP_REQUIRED")) {
    return "MEMBERSHIP_REQUIRED"
  }
  if (message.includes("路径越权")) {
    return "PATH_OUT_OF_CASE"
  }
  if (message.includes("路径不存在") || message.includes("FILE_NOT_FOUND")) {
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
  if (progress.status === "done") return 1
  if (progress.status === "error") {
    const totalChunks = progress.totalChunks ?? 0
    if (totalChunks > 0) {
      return Math.max(0.05, (progress.processedChunks ?? 0) / totalChunks)
    }
    return Math.max(0.05, progress.totalFiles > 0 ? progress.processedFiles / progress.totalFiles : 0.05)
  }
  if (progress.status === "scanning") return 0.05
  const totalChunks = progress.totalChunks ?? 0
  if (totalChunks > 0) {
    return Math.min(0.95, 0.1 + 0.85 * ((progress.processedChunks ?? 0) / totalChunks))
  }
  if (progress.totalFiles <= 0) return 0.1
  return Math.min(0.95, 0.1 + 0.85 * (progress.processedFiles / progress.totalFiles))
}

function progressMessage(progress: TimelineGenerationProgress) {
  if (progress.status === "scanning") return "正在扫描时间线文件..."
  if (progress.status === "done") {
    return `时间线提取完成：处理 ${progress.processedFiles} 个文件，提取 ${progress.extractedEvents} 条事件`
  }
  if (progress.status === "error") {
    return progress.error ? `时间线提取失败：${progress.error}` : "时间线提取失败"
  }
  if (progress.detail) {
    return progress.detail
  }
  if ((progress.totalChunks ?? 0) > 0) {
    return `正在分析 ${progress.processedChunks ?? 0}/${progress.totalChunks} 段`
  }
  if (progress.totalFiles > 0) {
    return `正在读取时间线文件：已处理 ${progress.processedFiles}/${progress.totalFiles} 个文件`
  }
  return "正在读取时间线文件..."
}

async function refreshTimelineState(casePath: string) {
  const appStore = useAppStore.getState()
  appStore.bumpDataVersion()

  const timelineStore = useTimelineEventsStore.getState()
  if (timelineStore.casePath === casePath) {
    await timelineStore.reloadEvents()
  }
}

function eventReferencesAnySource(event: TimelineEvent, sourceFiles: Set<string>): boolean {
  return event.refs.some((reference) => sourceFiles.has(normalizePath(reference).replace(/^\/+/, "")))
}

async function resolveTimelineTarget(
  input: TimelineExtractionTaskInput,
  casePath: string,
): Promise<ResolvedTimelineTarget> {
  if (input.scope === "case") {
    return {
      mode: input.mode ?? "update",
      sourceFilePath: getTimelineDirectoryPath(casePath),
      sourceFiles: [],
    }
  }

  if (input.scope !== "file") {
    throw new Error("UNSUPPORTED_SCOPE_PATH_COMBINATION：scope 只支持 file、case")
  }
  if (!input.path?.trim()) {
    throw new Error("UNSUPPORTED_SCOPE_PATH_COMBINATION：scope=file 时必须提供 path")
  }

  const sourceFile = await assertWithinCase(input.path, casePath)
  if (!isTimelineSupportedFile(sourceFile)) {
    throw new Error(
      `UNSUPPORTED_SCOPE_PATH_COMBINATION：时间线提取暂不支持 .${getTimelineFileExtension(sourceFile) || "unknown"} 文件`,
    )
  }

  const timelineFile = await ensureTimelineWorkspaceFile(casePath, sourceFile)
  await refreshCaseFiles(casePath)
  return {
    mode: "file",
    targetFile: timelineFile.absolutePath,
    sourceFilePath: timelineFile.absolutePath,
    sourceFiles: [timelineFile.relativePath],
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
  let sourceFilePath = getTimelineDirectoryPath(casePath)
  let sourceFiles: string[] = []
  let permit: WorkflowRunPermit | null = null
  let releasePermitAbortBinding: (() => void) | null = null

  const updateProgress = (progress: TimelineGenerationProgress) => {
    ctx.onProgress?.(progress)
    backgroundStore.updateTask(taskId, {
      progress: progressMessage(progress),
      progressRatio: progressRatio(progress),
    })
  }

  try {
    permit = beginWorkflowRun("timeline")
    releasePermitAbortBinding = bindWorkflowRunPermitToAbortSignal(permit, controller.signal)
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
      label: `时间线提取：${getFileName(sourceFilePath) || "时间线文件"}`,
      sourceFilePath,
      startedAt,
      abort: () => controller.abort(),
      open: () => useAppStore.getState().setActiveView("timeline"),
    })

    const generation = await generateTimeline({
      casePath,
      mode: target.mode,
      targetFile: target.targetFile,
      config: llmConfig,
      permit,
      signal: controller.signal,
      onProgress: updateProgress,
    })
    throwIfAborted(controller.signal)

    sourceFiles = generation.sourceFiles.length > 0
      ? generation.sourceFiles
      : sourceFiles
    const afterEvents = sortEvents(await readTimelineEvents(casePath))
    const sourceSet = new Set(sourceFiles)
    const runEvents = sourceSet.size > 0
      ? afterEvents.filter((event) => eventReferencesAnySource(event, sourceSet))
      : []
    await refreshTimelineState(casePath)

    backgroundStore.updateTask(taskId, {
      status: "done",
      progress: generation.failedFiles.length > 0
        ? `时间线提取完成，${generation.failedFiles.length} 个文件未成功`
        : "时间线提取已完成",
      progressRatio: 1,
    })

    return {
      taskId,
      status: "completed",
      extractedCount: generation.extractedCount,
      mergedCount: afterEvents.length,
      timeRange: computeTimeRange(runEvents),
      sampleEvents: runEvents.slice(0, 10),
      sourceFiles,
      failedFiles: generation.failedFiles,
      durationMs: getDuration(startedAt),
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const code = controller.signal.aborted ? "ABORTED" : classifyTaskError(message)

    backgroundStore.updateTask(taskId, code === "ABORTED"
      ? {
          status: "done",
          error: null,
          progress: "时间线提取已取消",
        }
      : {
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
      failedFiles: [],
      durationMs: getDuration(startedAt),
      error: { code, message },
    }
  } finally {
    releasePermitAbortBinding?.()
    if (permit) {
      finishWorkflowRun(permit)
    }
    ctx.abortSignal?.removeEventListener("abort", abortFromParent)
  }
}
