import type { AiToolDef } from "@/lib/ai-tools/registry"
import { getToolSpec } from "@/lib/ai-tools/definitions"
import { assertWithinCase } from "@/lib/ai-tools/shared/case-paths"
import { getRequiredString } from "@/lib/ai-tools/shared/common"
import {
  runContractReviewTask,
  type ContractReviewTaskInput,
  type ContractReviewTaskResult,
  type ContractRisk,
} from "@/lib/contract-review-task"
import { useAnalysisResultStore } from "@/stores/analysis-result-store"
import { normalizeLlmAccessError } from "@/lib/llm-access"

type ReviewProfile = NonNullable<ContractReviewTaskInput["reviewProfile"]>

const REVIEW_PROFILES = new Set<ReviewProfile>(["standard", "strict", "lenient"])
const SEVERITY_RANK: Record<ContractRisk["severity"], number> = {
  high: 3,
  medium: 2,
  low: 1,
}

function parseReviewProfile(value: unknown): ReviewProfile | undefined {
  return typeof value === "string" && REVIEW_PROFILES.has(value as ReviewProfile)
    ? value as ReviewProfile
    : undefined
}

function parseFocusClauses(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }

  const clauses = value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean)

  return clauses.length > 0 ? clauses : undefined
}

function parseArgs(args: Record<string, unknown>): ContractReviewTaskInput {
  return {
    path: getRequiredString(args, "path"),
    reviewProfile: parseReviewProfile(args.reviewProfile),
    focusClauses: parseFocusClauses(args.focusClauses),
  }
}

function trimForToolResult(value: string, maxLength: number) {
  const normalized = value.trim()
  if (normalized.length <= maxLength) {
    return normalized
  }
  return `${normalized.slice(0, maxLength)}...`
}

function countRisks(risks: ContractRisk[]) {
  return risks.reduce(
    (counts, risk) => ({
      ...counts,
      [risk.severity]: counts[risk.severity] + 1,
    }),
    { high: 0, medium: 0, low: 0 },
  )
}

function getTopRisks(risks: ContractRisk[]) {
  return [...risks]
    .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])
    .slice(0, 5)
    .map((risk) => ({
      clauseRef: risk.clauseRef,
      severity: risk.severity,
      issue: trimForToolResult(risk.issue, 100),
    }))
}

function getRetryable(code: string) {
  return code === "LLM_FAILURE" || code === "ABORTED"
}

function getHint(code: string) {
  switch (code) {
    case "MEMBERSHIP_REQUIRED":
      return "请开通猫头鹰会员后重试。"
    case "FILE_NOT_FOUND":
      return "请确认合同文件路径存在，或先用 list_directory 查找文件。"
    case "PATH_OUT_OF_CASE":
      return "只能审查当前案件目录内的合同文件。"
    case "UNSUPPORTED_FORMAT":
      return "请改用 .pdf、.docx、.md 或 .txt 合同文件。"
    case "ABORTED":
      return "用户已中止本次合同审查。"
    default:
      return "请稍后重试；如合同很长，可先让用户提供更明确的审查范围。"
  }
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
    return "FILE_NOT_FOUND"
  }
  if (message.includes("UNSUPPORTED_FORMAT")) {
    return "UNSUPPORTED_FORMAT"
  }
  return "LLM_FAILURE"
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

function buildSuccessToolResult(result: ContractReviewTaskResult, resultId: string) {
  return JSON.stringify(
    {
      taskId: result.taskId,
      resultId,
      summary: result.summary,
      riskCount: countRisks(result.riskList),
      topRisks: getTopRisks(result.riskList),
      keyTerms: result.keyTerms.map((term) => ({
        label: term.label,
        value: trimForToolResult(term.value, 80),
      })),
      reviewedAt: result.reviewedAt,
      warnings: result.warnings ?? [],
    },
    null,
    2,
  )
}

async function executeRunContractReview(
  input: ContractReviewTaskInput,
  casePath: string,
  ctx: { signal?: AbortSignal; onProgress?: (message: string) => void; conversationId?: string; messageId?: string },
): Promise<string> {
  try {
    const path = await assertWithinCase(input.path, casePath)
    const taskInput: ContractReviewTaskInput = { ...input, path }
    const result = await runContractReviewTask(taskInput, {
      casePath,
      abortSignal: ctx.signal,
      onProgress: (progress) => ctx.onProgress?.(progress.message),
    })

    if (result.status === "failed") {
      const code = result.error?.code ?? "LLM_FAILURE"
      const message = result.error?.message ?? "contract review failed"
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
      analysisType: "contract_review",
      data: {
        type: "contract_review",
        taskInput,
        result,
        sourceFilePath: path,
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

const spec = getToolSpec("run_contract_review")

export const runContractReviewTool: AiToolDef<Record<string, unknown>, string> = {
  name: "run_contract_review",
  description: spec.function.description,
  parameters: spec.function.parameters,
  permissions: ["read_case"],
  toolsets: ["general_chat", "document_task"],
  execute: (args, ctx) =>
    executeRunContractReview(parseArgs(args), ctx.casePath, {
      signal: ctx.signal,
      onProgress: ctx.onProgress,
      conversationId: ctx.conversationId,
      messageId: ctx.messageId,
    }),
}
