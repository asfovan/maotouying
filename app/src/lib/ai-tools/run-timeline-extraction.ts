import type { AiToolDef } from "@/lib/ai-tools/registry"
import type { ToolProgressUpdate } from "@/lib/ai-tools/context"
import { getToolSpec } from "@/lib/ai-tools/definitions"
import {
  runTimelineExtractionTask,
  type TimelineExtractionScope,
  type TimelineExtractionTaskInput,
  type TimelineExtractionTaskResult,
} from "@/lib/timeline-task"
import { getWorkflowActionDecision } from "@/lib/workflow-authorization"
import { useAnalysisResultStore } from "@/stores/analysis-result-store"
import type { TimelineGenerationProgress } from "@/lib/timeline-generator"
import { normalizeLlmAccessError } from "@/lib/llm-access"
import type { TimelineEvent } from "@/types/timeline"

const TIMELINE_SCOPES = new Set<TimelineExtractionScope>(["file", "case"])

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
  const parts = [
    `从 ${result.sourceFiles.length} 个文件提取 ${result.extractedCount} 条事件`,
    `案件累计 ${result.mergedCount} 条事件`,
    `时间跨度：${summarizeTimeRange(result)}`,
  ]
  if (result.failedFiles?.length) {
    parts.push(`${result.failedFiles.length} 个文件未成功提取`)
  }
  return parts.join("，")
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
    case "MEMBERSHIP_REQUIRED":
      return "请开通猫头鹰会员后重试。"
    case "PATH_NOT_FOUND":
      return "请确认文件路径存在，或先将所需文件加入时间线文件。"
    case "PATH_OUT_OF_CASE":
      return "只能提取当前案件目录内的材料时间线。"
    case "UNSUPPORTED_SCOPE_PATH_COMBINATION":
      return "scope=file 时 path 必须是支持的文件；scope=case 不需要 path。文件夹请先将所需文件加入时间线文件。"
    case "OCR_CONFLICT":
      return "当前材料可能正在被其他任务 OCR，稍后重试。"
    case "ABORTED":
      return "用户已中止本次时间线提取。"
    default:
      return "请稍后重试；如果文件很多，可先指定一个具体文件。"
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
  if (message.includes("MEMBERSHIP_REQUIRED")) {
    return "MEMBERSHIP_REQUIRED"
  }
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
      failedFiles: result.failedFiles?.slice(0, 10) ?? [],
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
  const totalChunks = progress.totalChunks ?? 0
  if (totalChunks > 0) {
    return Math.min(0.95, 0.1 + 0.85 * ((progress.processedChunks ?? 0) / totalChunks))
  }
  if (progress.totalFiles <= 0) {
    return 0.1
  }
  return Math.min(0.95, 0.1 + 0.85 * (progress.processedFiles / progress.totalFiles))
}

function progressMessage(progress: TimelineGenerationProgress) {
  if (progress.status === "scanning") {
    return "正在扫描时间线文件..."
  }
  if (progress.status === "done") {
    return "时间线提取已完成"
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
    const accessDecision = getWorkflowActionDecision("timeline", "execute")
    if (!accessDecision.allowed) {
      return JSON.stringify({
        ok: false,
        error: {
          code: "TIMELINE_WRITE_DISABLED",
          message: accessDecision.message,
          retryable: accessDecision.reason === "verification-required"
            || accessDecision.reason === "pending-verification",
          hint: "请直接读取相关材料并在聊天中正常回答，不要再次调用时间线持久化工具。",
        },
      }, null, 2)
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
      const message = result.error?.message ?? "timeline extraction failed"
      if (code === "MEMBERSHIP_REQUIRED") {
        throw normalizeLlmAccessError(new Error(
          message.includes("MEMBERSHIP_REQUIRED") ? message : `MEMBERSHIP_REQUIRED: ${message}`,
        ))!
      }
      return buildErrorResult(code, message)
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
    const accessError = normalizeLlmAccessError(error)
    if (accessError) {
      throw accessError
    }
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
