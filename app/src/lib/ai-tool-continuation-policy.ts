import type { ToolCallRequest } from "@/lib/llm-client"
import type { ToolExecutionResponse } from "@/lib/ai-tool-outcome"
import { joinPath, normalizePathForComparison, resolvePath } from "@/lib/path-utils"

export interface ToolRoundExecutionResult {
  call: ToolCallRequest
  response: ToolExecutionResponse
  executed: boolean
}

export type ToolContinuationDecision =
  | { action: "continue"; nextInstruction?: string }
  | {
      action: "finalize"
      reason: "full_document_partial" | "full_document_cancelled" | "full_document_failed"
      finalInstruction: string
    }

export interface ToolContinuationPolicy {
  prepareRound?: (calls: readonly ToolCallRequest[]) => void
  beforeExecute?: (call: ToolCallRequest) => ToolExecutionResponse | null
  afterRound?: (results: readonly ToolRoundExecutionResult[]) => ToolContinuationDecision
}

interface RestrictedFullDocumentTask {
  path?: string
  taskId?: string
  recoveryAction: "resume" | "preprocess_then_resume"
  hint?: string
  resumeAttempted: boolean
}

function parseArgs(call: ToolCallRequest): Record<string, unknown> {
  try {
    const parsed = JSON.parse(call.function.arguments) as unknown
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {}
  } catch {
    return {}
  }
}

function normalizedCallPath(call: ToolCallRequest, casePath: string): string | undefined {
  const path = parseArgs(call).path
  if (typeof path !== "string" || !path.trim()) return undefined
  const resolved = /^(?:[A-Za-z]:[\\/]|\/|\\\\)/.test(path)
    ? resolvePath(path)
    : resolvePath(joinPath(casePath, path))
  return normalizePathForComparison(resolved)
}

function isFileBatchCall(call: ToolCallRequest): boolean {
  const args = parseArgs(call)
  return call.function.name === "run_batch_analysis" && args.scope === "file"
}

function buildFinalInstruction(task: RestrictedFullDocumentTask, cancelled = false): string {
  return [
    cancelled ? "本次全文任务已取消，已有进度已保留。" : "本次全文任务未完成，已有进度已保留。",
    task.taskId ? `可恢复任务 ID：${task.taskId}。` : "如需继续，应使用原任务的恢复入口。",
    task.hint || (
      task.recoveryAction === "preprocess_then_resume"
        ? "请先完成缺失页面的正文提取，再恢复原任务。"
        : "可在后续请求中恢复原任务。"
    ),
    "请直接向用户说明实际完成范围、缺失范围和下一步；不得声称已经读完或总结全文，不得再调用任何工具。",
  ].join("\n")
}

function buildRestrictedNextRoundInstruction(task: RestrictedFullDocumentTask): string {
  return [
    "刚才的全文任务只完成了部分范围。",
    task.taskId
      ? `如果继续调用工具，唯一允许的动作是使用 resume_task_id=${task.taskId} 恢复原任务。`
      : "不要创建新任务，也不要改用局部读取拼接全文。",
    "如果不继续恢复，必须直接说明任务未完成、实际范围和下一步；不得输出或暗示已经完成全文总结。",
  ].join("\n")
}

function forbiddenResponse(task: RestrictedFullDocumentTask): ToolExecutionResponse {
  return {
    content: JSON.stringify({
      error: "FULL_DOCUMENT_FALLBACK_FORBIDDEN",
      message: "全文任务尚未完成；禁止降级为 read_file、创建同文件新任务或调用其他工具绕过 checkpoint。",
      taskId: task.taskId,
    }),
    outcome: {
      status: "failed",
      recoveryAction: task.recoveryAction,
      failureKind: "analysis_incomplete",
      scope: "file",
      ...(task.path ? { path: task.path } : {}),
      ...(task.taskId ? { taskId: task.taskId } : {}),
      ...(task.hint ? { hint: task.hint } : {}),
    },
  }
}

export function createFullDocumentContinuationPolicy(
  casePath: string,
): ToolContinuationPolicy {
  let restricted: RestrictedFullDocumentTask | null = null
  let blockedThisRound = false
  let sameRoundBatchPaths = new Set<string>()

  return {
    prepareRound(calls) {
      sameRoundBatchPaths = new Set(
        calls
          .filter(isFileBatchCall)
          .map((call) => normalizedCallPath(call, casePath))
          .filter((path): path is string => Boolean(path)),
      )
      blockedThisRound = false
    },

    beforeExecute(call) {
      if (!restricted) {
        if (
          call.function.name === "read_file"
          && sameRoundBatchPaths.has(normalizedCallPath(call, casePath) ?? "")
        ) {
          blockedThisRound = true
          return forbiddenResponse({
            path: typeof parseArgs(call).path === "string" ? parseArgs(call).path as string : undefined,
            recoveryAction: "resume",
            resumeAttempted: false,
            hint: "同一轮已经启动该文件的全文任务，不能同时用局部读取拼接全文。",
          })
        }
        return null
      }

      const args = parseArgs(call)
      const exactResume = call.function.name === "run_batch_analysis"
        && typeof restricted.taskId === "string"
        && args.resume_task_id === restricted.taskId
        && !restricted.resumeAttempted
        && restricted.recoveryAction === "resume"
      if (exactResume) {
        restricted.resumeAttempted = true
        return null
      }

      blockedThisRound = true
      return forbiddenResponse(restricted)
    },

    afterRound(results) {
      for (const result of results) {
        const outcome = result.response.outcome
        if (
          result.call.function.name !== "run_batch_analysis"
          || outcome?.scope !== "file"
        ) continue
        if (outcome.status === "completed") {
          if (!restricted?.taskId || restricted.taskId === outcome.taskId) {
            restricted = null
          }
          continue
        }

        const previousTask = restricted
        const nextTask: RestrictedFullDocumentTask = {
          path: outcome.path,
          taskId: outcome.taskId,
          recoveryAction: outcome.recoveryAction === "resume" ? "resume" : "preprocess_then_resume",
          hint: outcome.hint,
          resumeAttempted: previousTask && previousTask.taskId === outcome.taskId
            ? previousTask.resumeAttempted
            : false,
        }
        restricted = nextTask

        if (outcome.status === "cancelled") {
          return {
            action: "finalize",
            reason: "full_document_cancelled",
            finalInstruction: buildFinalInstruction(nextTask, true),
          }
        }
        if (outcome.status === "failed") {
          return {
            action: "finalize",
            reason: "full_document_failed",
            finalInstruction: buildFinalInstruction(nextTask),
          }
        }
        if (nextTask.recoveryAction === "preprocess_then_resume" || nextTask.resumeAttempted) {
          return {
            action: "finalize",
            reason: "full_document_partial",
            finalInstruction: buildFinalInstruction(nextTask),
          }
        }
        if (blockedThisRound) {
          return {
            action: "finalize",
            reason: "full_document_partial",
            finalInstruction: buildFinalInstruction(nextTask),
          }
        }
        return {
          action: "continue",
          nextInstruction: buildRestrictedNextRoundInstruction(nextTask),
        }
      }

      if (blockedThisRound && restricted) {
        return {
          action: "finalize",
          reason: "full_document_partial",
          finalInstruction: buildFinalInstruction(restricted),
        }
      }
      return { action: "continue" }
    },
  }
}
