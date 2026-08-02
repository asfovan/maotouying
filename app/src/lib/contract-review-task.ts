import { getFileFingerprint, readFile, type FileFingerprint } from "@/commands/fs"
import { getOcrAvailabilityFromConfig } from "@/hooks/use-llm-config-for-ocr"
import { createAppError } from "@/lib/app-error"
import {
  appendContractReviewRecord,
  type ContractReviewHistoryRecord,
} from "@/lib/contract-review-history"
import {
  DEFAULT_CONTRACT_REVIEW_CONFIG,
  buildContractChunkMessages,
  buildSummaryMessages,
  type ContractElements,
  type ContractFocusArea,
  type ContractReviewConfig,
  type ContractReviewResult,
  type ContractRisk as PromptContractRisk,
  type ContractSummary,
} from "@/lib/contract-review-prompts"
import {
  readCaseDocumentText,
  UNIFIED_DOCUMENT_READ_EXTENSIONS,
} from "@/lib/document-text"
import { streamChat, type ChatMessage } from "@/lib/llm-client"
import {
  buildLongDocumentChunks,
  runLongDocumentTask,
  type LongDocumentChunk,
} from "@/lib/long-document"
import {
  estimateChatRequestTokens,
  getEffectiveInputTokenBudget,
} from "@/lib/llm-context-budget"
import { validateChatLlmConfig } from "@/lib/llm-config"
import { assertWithinCase } from "@/lib/ai-tools/shared/case-paths"
import { throwIfAborted } from "@/lib/ai-tools/shared/common"
import { getFileName, relativePath } from "@/lib/path-utils"
import { useAppStore, type LlmConfig } from "@/stores/app-store"
import { useBackgroundTaskStore } from "@/stores/background-task-store"
import {
  assertWorkflowRunPermit,
  beginWorkflowRun,
  bindWorkflowRunPermitToAbortSignal,
  finishWorkflowRun,
  type WorkflowRunPermit,
} from "@/lib/workflow-authorization"
import type { Case } from "@/types/case"

export interface ContractReviewTaskInput {
  path: string
  reviewProfile?: "standard" | "strict" | "lenient"
  focusClauses?: string[]
  config?: ContractReviewConfig
}

export interface ContractRisk {
  clauseRef: string
  severity: "high" | "medium" | "low"
  issue: string
  suggestion?: string
  legalBasis?: string
  excerpt?: string
  category?: string
}

export interface ContractKeyTerm {
  label: string
  value: string
  location?: string
}

export interface ContractReviewTaskResult {
  taskId: string
  status: "completed" | "failed"
  riskList: ContractRisk[]
  keyTerms: ContractKeyTerm[]
  summary: string
  reviewedAt: number
  durationMs: number
  sourceFilePath: string
  fileLabel: string
  config?: ContractReviewConfig
  reviewResult?: ContractReviewResult
  warnings?: string[]
  error?: { code: string; message: string }
}

export interface TaskProgress {
  phase: "reading" | "analyzing_elements" | "analyzing_risks" | "analyzing_summary"
  message: string
  progressRatio: number
}

const STRICT_FOCUS_AREAS: ContractFocusArea[] = [
  "breach",
  "amount",
  "term",
  "dispute",
  "confidentiality",
]
const PLAIN_TEXT_CONTRACT_EXTENSIONS = new Set(["md", "markdown", "txt"])
const SUPPORTED_CONTRACT_EXTENSIONS = new Set([
  "pdf",
  "docx",
  ...PLAIN_TEXT_CONTRACT_EXTENSIONS,
])
const CONTRACT_CHUNK_CHARS = 12_000
const CONTRACT_CHUNK_OVERLAP_CHARS = 800

type ContractTextChunk = LongDocumentChunk

function contractFingerprintsEqual(left: FileFingerprint, right: FileFingerprint): boolean {
  return (
    left.sizeBytes === right.sizeBytes
    && left.modifiedNs === right.modifiedNs
    && left.sha256 === right.sha256
  )
}

function stripCodeFence(content: string) {
  const trimmed = content.trim()
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  return fenced?.[1]?.trim() ?? trimmed
}

function parseJsonObject(content: string) {
  const normalized = stripCodeFence(content)
  const start = normalized.indexOf("{")
  const end = normalized.lastIndexOf("}")
  const candidate =
    start >= 0 && end >= start ? normalized.slice(start, end + 1) : normalized

  return JSON.parse(candidate) as Record<string, unknown>
}

function asString(value: unknown, fallback = "") {
  return typeof value === "string" ? value.trim() : fallback
}

function boundedString(value: unknown, fallback: string, maxLength: number): string {
  return asString(value, fallback).slice(0, maxLength)
}

function asNullableString(value: unknown) {
  const normalized = asString(value)
  return normalized || null
}

function asStringArray(value: unknown) {
  if (!Array.isArray(value)) {
    return []
  }

  return value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean)
}

function normalizeElements(payload: Record<string, unknown>): ContractElements {
  return {
    party_a: boundedString(payload.party_a, "未识别", 2_000),
    party_b: boundedString(payload.party_b, "未识别", 2_000),
    contract_type: boundedString(payload.contract_type, "未识别", 1_000),
    subject: boundedString(payload.subject, "未识别", 2_000),
    amount: asNullableString(payload.amount),
    start_date: asNullableString(payload.start_date),
    end_date: asNullableString(payload.end_date),
    jurisdiction: asNullableString(payload.jurisdiction),
    key_obligations: asStringArray(payload.key_obligations)
      .slice(0, 100)
      .map((item) => item.slice(0, 1_000)),
  }
}

function normalizeRisks(payload: Record<string, unknown>): PromptContractRisk[] {
  const risks = Array.isArray(payload.risks) ? payload.risks : []
  return risks.map((item) => {
    const risk = (item ?? {}) as Record<string, unknown>
    const severity = asString(risk.severity) as PromptContractRisk["severity"]
    return {
      severity: severity === "high" || severity === "low" ? severity : "medium",
      category: boundedString(risk.category, "未分类", 300),
      clause_reference: boundedString(risk.clause_reference, "条款位置未识别", 800),
      description: boundedString(risk.description, "未给出风险说明", 3_000),
      suggestion: boundedString(risk.suggestion, "未给出修改建议", 3_000),
    }
  })
}

function normalizeSummary(payload: Record<string, unknown>): ContractSummary {
  const overall = asString(payload.overall_assessment) as ContractSummary["overall_assessment"]
  return {
    overall_assessment:
      overall === "high_risk" || overall === "low_risk" ? overall : "medium_risk",
    summary: asString(payload.summary, "未生成综合评估。"),
    top_priorities: asStringArray(payload.top_priorities),
  }
}

function getDuration(startedAt: number) {
  return Math.max(0, Date.now() - startedAt)
}

function getProgressRatio(phase: TaskProgress["phase"]) {
  switch (phase) {
    case "reading":
      return 0.12
    case "analyzing_elements":
      return 0.35
    case "analyzing_risks":
      return 0.68
    case "analyzing_summary":
      return 0.9
  }
}

function getExtension(filePath: string) {
  const name = getFileName(filePath)
  const dotIndex = name.lastIndexOf(".")
  return dotIndex >= 0 ? name.slice(dotIndex + 1).toLowerCase() : ""
}

function isOcrConflictErrorMessage(message: string) {
  return message.startsWith("当前正在执行") && message.includes("发起 OCR")
}

function buildConfig(input: ContractReviewTaskInput): ContractReviewConfig {
  if (input.config) {
    return input.config
  }

  switch (input.reviewProfile) {
    case "strict":
      return {
        ...DEFAULT_CONTRACT_REVIEW_CONFIG,
        focusAreas: STRICT_FOCUS_AREAS,
      }
    case "lenient":
      return {
        ...DEFAULT_CONTRACT_REVIEW_CONFIG,
        focusAreas: [],
      }
    case "standard":
    default:
      return DEFAULT_CONTRACT_REVIEW_CONFIG
  }
}

function withFocusClauseHint(contractText: string, focusClauses?: string[]) {
  const clauses = (focusClauses ?? []).map((item) => item.trim()).filter(Boolean)
  if (clauses.length === 0) {
    return contractText
  }

  return [
    `本次审查需重点关注这些条款编号或位置：${clauses.join("、")}。`,
    "仍需覆盖合同整体风险，不要只看这些条款。",
    "",
    contractText,
  ].join("\n")
}

export function buildContractTextChunks(contractText: string): ContractTextChunk[] {
  return buildLongDocumentChunks(contractText, {
    maxChunkChars: CONTRACT_CHUNK_CHARS,
    overlapChars: CONTRACT_CHUNK_OVERLAP_CHARS,
    trim: true,
  })
}

function pickMostFrequentString(values: string[], fallback: string): string {
  const meaningful = values
    .map((value) => value.trim())
    .filter((value) => value && value !== "未识别" && value !== "未明确")
  if (meaningful.length === 0) {
    return fallback
  }
  const counts = new Map<string, number>()
  for (const value of meaningful) {
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || right[0].length - left[0].length)[0]?.[0]
    ?? fallback
}

function pickNullableString(values: Array<string | null>): string | null {
  const selected = pickMostFrequentString(
    values.filter((value): value is string => Boolean(value)),
    "",
  )
  return selected || null
}

function mergeContractElements(elements: ContractElements[]): ContractElements {
  return {
    party_a: pickMostFrequentString(elements.map((item) => item.party_a), "未识别"),
    party_b: pickMostFrequentString(elements.map((item) => item.party_b), "未识别"),
    contract_type: pickMostFrequentString(
      elements.map((item) => item.contract_type),
      "未识别",
    ),
    subject: pickMostFrequentString(elements.map((item) => item.subject), "未识别"),
    amount: pickNullableString(elements.map((item) => item.amount)),
    start_date: pickNullableString(elements.map((item) => item.start_date)),
    end_date: pickNullableString(elements.map((item) => item.end_date)),
    jurisdiction: pickNullableString(elements.map((item) => item.jurisdiction)),
    key_obligations: Array.from(
      new Set(elements.flatMap((item) => item.key_obligations).filter(Boolean)),
    ).slice(0, 100),
  }
}

function mergeContractRisks(riskGroups: PromptContractRisk[][]): PromptContractRisk[] {
  const merged = new Map<string, PromptContractRisk>()
  for (const risk of riskGroups.flat()) {
    const key = [
      risk.severity,
      risk.category,
      risk.clause_reference,
      risk.description,
    ].join("::")
    if (!merged.has(key)) {
      merged.set(key, risk)
    }
  }
  return [...merged.values()].slice(0, 500)
}

function selectRisksForSummary(
  config: LlmConfig,
  elements: ContractElements,
  risks: PromptContractRisk[],
): PromptContractRisk[] {
  const severityOrder: Record<PromptContractRisk["severity"], number> = {
    high: 0,
    medium: 1,
    low: 2,
  }
  const ordered = [...risks].sort(
    (left, right) => severityOrder[left.severity] - severityOrder[right.severity],
  )
  const target = Math.floor(getEffectiveInputTokenBudget(config) * 0.65)
  const selected: PromptContractRisk[] = []
  for (const risk of ordered) {
    selected.push(risk)
    if (estimateChatRequestTokens(buildSummaryMessages(elements, selected)).total > target) {
      selected.pop()
      break
    }
  }
  return selected
}

async function collectModelResponse(
  config: LlmConfig,
  messages: ChatMessage[],
  signal: AbortSignal,
) {
  let response = ""
  let streamError: Error | null = null
  let finishReason: "stop" | "tool_calls" | "length" | null = null

  await streamChat(
    config,
    messages,
    {
      onToken: (token) => {
        response += token
      },
      onDone: () => {},
      onError: (error) => {
        streamError = error
      },
      onFinishReason: (reason) => {
        finishReason = reason
      },
    },
    { signal },
  )

  throwIfAborted(signal)

  if (streamError) {
    throw streamError
  }

  if (finishReason === "length") {
    throw createAppError(
      "INPUT_TOO_HEAVY",
      "LLM_LENGTH_LIMIT：模型输出超过长度限制。",
      { hint: "请缩短合同或降低审查范围后重试，或换用上下文更长的模型。" },
    )
  }

  return response.trim()
}

async function readContractContent({
  casePath,
  filePath,
  llmConfig,
  signal,
  onProgress,
}: {
  casePath: string
  filePath: string
  llmConfig: LlmConfig
  signal: AbortSignal
  onProgress: (message: string) => void
}) {
  const extension = getExtension(filePath)
  if (!SUPPORTED_CONTRACT_EXTENSIONS.has(extension)) {
    throw createAppError(
      "UNSUPPORTED_FORMAT",
      "UNSUPPORTED_FORMAT：合同审查仅支持 .pdf、.docx、.md、.txt 文件。",
      { hint: ".doc 等旧版格式请先在 Word/WPS 中另存为 .docx。" },
    )
  }

  if (UNIFIED_DOCUMENT_READ_EXTENSIONS.has(extension)) {
    try {
      const result = await readCaseDocumentText({
        casePath,
        absoluteFilePath: filePath,
        ocrConfig: getOcrAvailabilityFromConfig(llmConfig).config,
        owner: "contract-review",
        bumpDataVersion: true,
        signal,
        onProgress: (progress) => onProgress(progress.message),
      })
      if (result.source === "cache") {
        onProgress("已命中 OCR 缓存，正在准备合同正文...")
      }
      if (result.text.trim()) {
        return result.text.trim()
      }
    } catch (error) {
      if (isOcrConflictErrorMessage(error instanceof Error ? error.message : String(error))) {
        throw error
      }

      const detail = error instanceof Error ? error.message : String(error)
      throw createAppError(
        "FILE_IO",
        `未能提取合同正文${detail ? `：${detail}` : "。"}`,
        { hint: "请确认文件包含可读文本；图片或扫描件需先启用 OCR。" },
      )
    }
  }

  const content = (await readFile(filePath)).trim()
  if (
    !content ||
    content.startsWith("[Document:") ||
    content.startsWith("[Image:") ||
    content.startsWith("[Binary file:")
  ) {
    throw createAppError("FILE_IO", "未能提取合同正文。", {
      hint: "请先确认文件包含可读文本，或在设置中启用 OCR 后重试。",
    })
  }

  return content
}

function getCaseForTask(casePath?: string): Case {
  const currentCase = useAppStore.getState().currentCase
  if (!casePath) {
    if (!currentCase) {
      throw createAppError("MISSING_CONFIG", "未打开案件。")
    }
    return currentCase
  }

  if (currentCase?.path === casePath) {
    return currentCase
  }

  return {
    name: getFileName(casePath) || "当前案件",
    path: casePath,
    createdAt: new Date().toISOString(),
  }
}

function overallAssessmentLabel(value: ContractSummary["overall_assessment"]) {
  switch (value) {
    case "high_risk":
      return "整体高风险"
    case "medium_risk":
      return "整体中风险"
    case "low_risk":
      return "整体低风险"
  }
}

function buildTaskSummary(summary: ContractSummary) {
  return `${overallAssessmentLabel(summary.overall_assessment)}。${summary.summary}`.trim()
}

function buildKeyTerms(elements: ContractElements): ContractKeyTerm[] {
  const terms: ContractKeyTerm[] = [
    { label: "甲方", value: elements.party_a || "未识别" },
    { label: "乙方", value: elements.party_b || "未识别" },
    { label: "合同类型", value: elements.contract_type || "未识别" },
    { label: "合同标的", value: elements.subject || "未识别" },
    { label: "合同金额", value: elements.amount || "未明确" },
    {
      label: "履行期限",
      value: `${elements.start_date || "未明确"} 至 ${elements.end_date || "未明确"}`,
    },
    { label: "争议解决 / 管辖", value: elements.jurisdiction || "未明确" },
  ]

  if (elements.key_obligations.length > 0) {
    terms.push({
      label: "核心义务",
      value: elements.key_obligations.slice(0, 3).join("；"),
    })
  }

  return terms
}

function buildRiskList(risks: PromptContractRisk[]): ContractRisk[] {
  return risks.map((risk) => ({
    clauseRef: risk.clause_reference || "条款位置未识别",
    severity: risk.severity,
    issue: risk.description || "未给出风险说明",
    suggestion: risk.suggestion || undefined,
    category: risk.category || undefined,
  }))
}

function classifyTaskError(message: string): string {
  if (message.includes("MEMBERSHIP_REQUIRED")) {
    return "MEMBERSHIP_REQUIRED"
  }
  if (message.includes("PERMISSION_DENIED")) {
    return "WORKFLOW_NOT_AUTHORIZED"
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

export async function runContractReviewTask(
  input: ContractReviewTaskInput,
  ctx: {
    casePath?: string
    llmConfig?: LlmConfig
    abortSignal?: AbortSignal
    onAbortController?: (controller: AbortController) => void
    onSourceText?: (text: string) => void
    onProgress?: (progress: TaskProgress) => void
  } = {},
): Promise<ContractReviewTaskResult> {
  const startedAt = Date.now()
  const taskId = `contract-review-${startedAt}`
  const currentCase = getCaseForTask(ctx.casePath)
  const llmConfig = ctx.llmConfig ?? useAppStore.getState().llmConfig
  const controller = new AbortController()
  const abortFromParent = () => controller.abort()
  if (ctx.abortSignal?.aborted) {
    controller.abort()
  } else {
    ctx.abortSignal?.addEventListener("abort", abortFromParent, { once: true })
  }
  ctx.onAbortController?.(controller)

  const signal = controller.signal
  const backgroundStore = useBackgroundTaskStore.getState()
  let filePath = input.path
  let fileLabel = relativePath(currentCase.path, filePath) ?? getFileName(filePath)
  let permit: WorkflowRunPermit | null = null
  let releasePermitAbortBinding: (() => void) | null = null

  const updateProgress = (progress: TaskProgress) => {
    ctx.onProgress?.(progress)
    backgroundStore.updateTask(taskId, {
      progress: progress.message,
      progressRatio: progress.progressRatio,
    })
  }

  try {
    permit = beginWorkflowRun("contract_review")
    const activePermit = permit
    releasePermitAbortBinding = bindWorkflowRunPermitToAbortSignal(activePermit, signal)
    backgroundStore.addTask({
      id: taskId,
      taskType: "contract-review",
      label: `合同审查：${fileLabel}`,
      sourceFilePath: filePath,
      startedAt,
      abort: () => controller.abort(),
      open: () => {
        const appStore = useAppStore.getState()
        appStore.setContractReviewFile(filePath)
        appStore.setActiveView("contract-review")
      },
    })

    const configError = validateChatLlmConfig(llmConfig)
    if (configError) {
      throw createAppError("MISSING_CONFIG", configError)
    }

    filePath = await assertWithinCase(input.path, currentCase.path)
    fileLabel = relativePath(currentCase.path, filePath) ?? getFileName(filePath)
    const sourceFingerprint = await getFileFingerprint(filePath)
    const assertContractSourceCurrent = async () => {
      const currentFingerprint = await getFileFingerprint(filePath)
      if (!contractFingerprintsEqual(sourceFingerprint, currentFingerprint)) {
        throw createAppError(
          "FILE_CONFLICT",
          "合同文件在审查期间发生变化，已放弃本次结果。",
          { hint: "请等待外部编辑或同步完成后重新审查。" },
        )
      }
    }

    updateProgress({
      phase: "reading",
      message: "正在读取合同正文...",
      progressRatio: getProgressRatio("reading"),
    })
    const contractText = await readContractContent({
      casePath: currentCase.path,
      filePath,
      llmConfig,
      signal,
      onProgress: (message) => {
        updateProgress({
          phase: "reading",
          message,
          progressRatio: getProgressRatio("reading"),
        })
      },
    })
    ctx.onSourceText?.(contractText)

    const config = buildConfig(input)
    const { elements, risks } = await runLongDocumentTask({
      text: contractText,
      mode: "structured-extract",
      chunkOptions: {
        maxChunkChars: CONTRACT_CHUNK_CHARS,
        overlapChars: CONTRACT_CHUNK_OVERLAP_CHARS,
        trim: true,
      },
      concurrency: 1,
      signal,
      assertSourceCurrent: assertContractSourceCurrent,
      onChunksReady: (chunks) => updateProgress({
        phase: "analyzing_elements",
        message: `已将合同划分为 ${chunks.length} 个文本块，正在提取要素和风险...`,
        progressRatio: getProgressRatio("analyzing_elements"),
      }),
      processChunk: async (chunk, context) => {
        throwIfAborted(context.signal)
        assertWorkflowRunPermit(activePermit, "contract_review")
        updateProgress({
          phase: "analyzing_risks",
          message: `正在审查第 ${chunk.index + 1}/${context.totalChunks} 个文本块...`,
          progressRatio: 0.25 + ((chunk.index + 1) / Math.max(1, context.totalChunks)) * 0.5,
        })
        const response = await collectModelResponse(
          llmConfig,
          buildContractChunkMessages(
            fileLabel,
            `${chunk.index + 1}/${context.totalChunks}（字符 ${chunk.start}-${chunk.end}）`,
            withFocusClauseHint(chunk.text, input.focusClauses),
            config,
          ),
          context.signal,
        )
        assertWorkflowRunPermit(activePermit, "contract_review")
        const payload = parseJsonObject(response)
        const rawElements = (
          payload.elements && typeof payload.elements === "object"
            ? payload.elements
            : {}
        ) as Record<string, unknown>
        return {
          elements: normalizeElements(rawElements),
          risks: normalizeRisks(payload),
        }
      },
      merge: (results) => ({
        elements: mergeContractElements(results.map((result) => result.elements)),
        risks: mergeContractRisks(results.map((result) => result.risks)),
      }),
    })
    const summaryRisks = selectRisksForSummary(llmConfig, elements, risks)

    updateProgress({
      phase: "analyzing_summary",
      message: "正在生成综合评估...",
      progressRatio: getProgressRatio("analyzing_summary"),
    })
    const summaryResponse = await collectModelResponse(
      llmConfig,
      buildSummaryMessages(elements, summaryRisks, risks.length),
      signal,
    )
    assertWorkflowRunPermit(permit, "contract_review")
    const summary = normalizeSummary(parseJsonObject(summaryResponse))
    await assertContractSourceCurrent()
    if (risks.some((risk) => risk.severity === "high")) {
      summary.overall_assessment = "high_risk"
    } else if (
      summary.overall_assessment === "low_risk"
      && risks.some((risk) => risk.severity === "medium")
    ) {
      summary.overall_assessment = "medium_risk"
    }
    const reviewedAt = new Date()
    const reviewResult: ContractReviewResult = { elements, risks, summary }
    const durationMs = getDuration(startedAt)

    const record: ContractReviewHistoryRecord = {
      id: crypto.randomUUID(),
      contractFilePath: filePath,
      contractFileName: fileLabel,
      contractType: config.contractType,
      perspective: config.perspective,
      reviewedAt: reviewedAt.toISOString(),
      overallAssessment: summary.overall_assessment,
      riskCount: risks.length,
      config,
      result: reviewResult,
    }
    const warnings: string[] = []
    assertWorkflowRunPermit(permit, "contract_review")
    try {
      await appendContractReviewRecord(currentCase.path, record)
    } catch (historyError) {
      warnings.push(
        `审查结果已生成，但历史记录保存失败：${historyError instanceof Error ? historyError.message : String(historyError)}`,
      )
    }
    assertWorkflowRunPermit(permit, "contract_review")

    backgroundStore.updateTask(taskId, {
      status: "done",
      progress: "合同审查已完成",
      progressRatio: 1,
    })

    return {
      taskId,
      status: "completed",
      riskList: buildRiskList(risks),
      keyTerms: buildKeyTerms(elements),
      summary: buildTaskSummary(summary),
      reviewedAt: reviewedAt.getTime(),
      durationMs,
      sourceFilePath: filePath,
      fileLabel,
      config,
      reviewResult,
      ...(warnings.length > 0 ? { warnings } : {}),
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const aborted = signal.aborted
    backgroundStore.updateTask(taskId, aborted
      ? {
          status: "done",
          error: null,
          progress: "合同审查已取消",
        }
      : {
          status: "error",
          error: message,
          progress: `合同审查失败：${message}`,
        })

    return {
      taskId,
      status: "failed",
      riskList: [],
      keyTerms: [],
      summary: "",
      reviewedAt: Date.now(),
      durationMs: getDuration(startedAt),
      sourceFilePath: filePath,
      fileLabel,
      error: {
        code: aborted ? "ABORTED" : classifyTaskError(message),
        message,
      },
    }
  } finally {
    releasePermitAbortBinding?.()
    if (permit) {
      finishWorkflowRun(permit)
    }
    ctx.abortSignal?.removeEventListener("abort", abortFromParent)
  }
}
