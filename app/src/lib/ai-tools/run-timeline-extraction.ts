import type { AiToolDef } from "@/lib/ai-tools/registry"
import type { ToolProgressUpdate } from "@/lib/ai-tools/context"
import { getToolSpec } from "@/lib/ai-tools/definitions"
import {
  runTimelineExtractionTask,
  type TimelineExtractionScope,
  type TimelineExtractionTaskInput,
  type TimelineExtractionTaskResult,
} from "@/lib/timeline-task"
import { buildVipWorkflowBlockResult } from "@/lib/workflow-vip-access"
import { useAnalysisResultStore } from "@/stores/analysis-result-store"
import type { TimelineGenerationProgress } from "@/lib/timeline-generator"
import type { TimelineEvent } from "@/types/timeline"

const TIMELINE_SCOPES = new Set<TimelineExtractionScope>(["file", "directory", "case"])

function parseScope(value: unknown): TimelineExtractionScope {
  if (typeof value === "string" && TIMELINE_SCOPES.has(value as TimelineExtractionScope)) {
    return value as TimelineExtractionScope
  }

  throw new Error("工具参数缺失或无效：scope")
}

function parseArgs(args: Record<string, unknown>): TimelineExtractionTaskInput {
  return {
    scope: parseScope(args.scope),
    path: typeof args.path === "string" && args.path.trim() ? args.path.trim() : undefined,
  }
}

function trimForToolResult(value: string, maxLength: number) {
  const normalized = value.trim()
  if (normalized.length <= maxLength) {
    return normalized
  }
  return `${normalized.slice(0, maxLength)}...`
}

function summarizeTimeRange(result: TimelineExtractionTaskResult) {
  if (!result.timeRange) {
    return "暂无明确时间跨度"
  }
  return `${result.timeRange.earliest} 至 ${result.timeRange.latest}`
}

function buildSummary(result: TimelineExtractionTaskResult) {
  return [
    `从 ${result.sourceFiles.length} 个文件提取 ${result.extractedCount} 条新增事件`,
    `案件累计 ${result.mergedCount} 条事件`,
    `时间跨度：${summarizeTimeRange(result)}`,
  ].join("，")
}

function compactEvent(event: TimelineEvent) {
  return {
    date: event.date,
    event: trimForToolResult(event.event, 60),
    parties: event.parties.slice(0, 5),
  }
}

function getRetryable(code: string) {
  return code === "LLM_FAILURE" || code === "OCR_CONFLICT" || code === "ABORTED"
}

function getHint(code: string) {
  switch (code) {
    case "PATH_NOT_FOUND":
      return "请确认文件或目录路径存在，或先用 list_directory 查找材料。"
    case "PATH_OUT_OF_CASE":
      return "只能提取当前案件目录内的材料时间线。"
    case "UNSUPPORTED_SCOPE_PATH_COMBINATION":
      return "scope=file 时 path 必须是支持的文件；scope=directory 时 path 必须是目录；scope=case 不需要 path。"
    case "OCR_CONFLICT":
      return "当前材料可能正在被其他任务 OCR，稍后重试。"
    case "ABORTED":
      return "用户已中止本次时间线提取。"
    default:
      return "请稍后重试；如果材料很多，可先指定具体文件或目录。"
  }
}

function buildErrorResult(code: string, message: string) {
  return JSON.stringify(
    {
      ok: false,
      error: {
        code,
        message,
        retryable: getRetryable(code),
        hint: getHint(code),
      },
    },
    null,
    2,
  )
}

function classifyThrownError(message: string) {
  if (message === "aborted") {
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
  if (message.includes("scope")) {
    return "UNSUPPORTED_SCOPE_PATH_COMBINATION"
  }
  return "LLM_FAILURE"
}

function buildSuccessToolResult(result: TimelineExtractionTaskResult, resultId: string) {
  return JSON.stringify(
    {
      taskId: result.taskId,
      resultId,
      summary: buildSummary(result),
      extractedCount: result.extractedCount,
      mergedCount: result.mergedCount,
      timeRange: result.timeRange,
      sampleEvents: result.sampleEvents.slice(0, 10).map(compactEvent),
      sourceFiles: result.sourceFiles.slice(0, 10),
    },
    null,
    2,
  )
}

function progressRatio(progress: TimelineGenerationProgress) {
  if (progress.status === "done") {
    return 1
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
    return "时间线提取已完成"
  }
  if (progress.totalFiles > 0) {
    return `已处理 ${progress.processedFiles}/${progress.totalFiles} 个文件，已提取 ${progress.extractedEvents} 条事件`
  }
  return "正在提取时间事件..."
}

async function executeRunTimelineExtraction(
  args: Record<string, unknown>,
  ctx: {
    casePath: string
    signal?: AbortSignal
    onProgress?: (progress: string | ToolProgressUpdate) => void
    conversationId?: string
    messageId?: string
  },
): Promise<string> {
  try {
    const accessBlock = await buildVipWorkflowBlockResult({
      workflowKey: "timeline",
      workflowTitle: "时间线",
      fallbackInstruction: "不要再次调用 run_timeline_extraction。请改用 read_file、list_directory 或 search_in_directory 读取相关材料,然后以普通聊天回答形式梳理时间信息;不要写入或合并案件时间线。",
    })
    if (accessBlock) {
      return accessBlock
    }

    const input = parseArgs(args)
    const result = await runTimelineExtractionTask(input, {
      casePath: ctx.casePath,
      abortSignal: ctx.signal,
      onProgress: (progress) => {
        ctx.onProgress?.({
          message: progressMessage(progress),
          progressRatio: progressRatio(progress),
          status: progress.status === "error" ? "error" : progress.status === "done" ? "done" : "running",
        })
      },
    })

    if (result.status === "failed") {
      const code = result.error?.code ?? "LLM_FAILURE"
      return buildErrorResult(code, result.error?.message ?? "timeline extraction failed")
    }

    const resultId = crypto.randomUUID()
    useAnalysisResultStore.getState().add({
      resultId,
      conversationId: ctx.conversationId ?? "unknown",
      messageId: ctx.messageId ?? "unknown",
      analysisType: "timeline_extraction",
      data: {
        type: "timeline_extraction",
        taskInput: input,
        result,
        casePath: ctx.casePath,
      },
      createdAt: Date.now(),
    })

    return buildSuccessToolResult(result, resultId)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return buildErrorResult(classifyThrownError(message), message)
  }
}

const spec = getToolSpec("run_timeline_extraction")

export const runTimelineExtractionTool: AiToolDef<Record<string, unknown>, string> = {
  name: "run_timeline_extraction",
  description: spec.function.description,
  parameters: spec.function.parameters,
  permissions: ["read_case"],
  toolsets: ["general_chat", "document_task"],
  execute: (args, ctx) =>
    executeRunTimelineExtraction(args, {
      casePath: ctx.casePath,
      signal: ctx.signal,
      onProgress: ctx.onProgress,
      conversationId: ctx.conversationId,
      messageId: ctx.messageId,
    }),
}
