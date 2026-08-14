import { deleteFile, fileExists, listDirectory, readFile, writeFile } from "@/commands/fs"
import { getOcrAvailabilityFromConfig } from "@/hooks/use-llm-config-for-ocr"
import { CANCELLED_MESSAGE, createAppError } from "@/lib/app-error"
import {
  appendDocumentDesensitizationRecord,
  readDocumentDesensitizationHistory,
  replaceDocumentDesensitizationRecord,
  type DocumentDesensitizationHistoryRecord,
} from "@/lib/document-desensitization-history"
import {
  normalizeDocumentDesensitizationConfig,
  snapshotDocumentDesensitizationConfig,
} from "@/lib/document-desensitization-config"
import { extractAndOrganizeDocument } from "@/lib/document-extract-pipeline"
import {
  buildDocumentDesensitizationEntityMessages,
  DEFAULT_DOCUMENT_DESENSITIZATION_CONFIG,
  getActiveCustomDesensitizationFields,
  getSelectedDesensitizationFields,
  validateDocumentDesensitizationConfig,
  type CustomDesensitizationField,
  type DesensitizationFieldId,
  type DocumentDesensitizationConfig,
  type DocumentDesensitizationFieldResult,
  type DocumentDesensitizationResult,
} from "@/lib/document-desensitization-prompts"
import {
  createLlmLengthLimitError,
  getDocumentDesensitizationChunkSize,
} from "@/lib/document-desensitization-processing"
import {
  applyLocalEntityReplacements,
  applyRegexFields,
  createDocumentDesensitizationRegistry,
  hasEntityExtractionWork,
  snapshotDocumentDesensitizationRegistry,
  type DocumentDesensitizationEntities,
  type ReplacementFieldKey,
  type ReplacementFieldStatUpdate,
} from "@/lib/document-desensitization-entity-replace"
import { sanitizeFilename } from "@/lib/file-name"
import { assertWithinCase } from "@/lib/ai-tools/shared/case-paths"
import { streamChat, type ChatMessage } from "@/lib/llm-client"
import { runLongDocumentTask } from "@/lib/long-document"
import { getEffectiveInputTokenBudget } from "@/lib/llm-context-budget"
import { validateChatLlmConfig } from "@/lib/llm-config"
import { createUnifiedDiffPreview, sha256Text, type ReviewNote, type TextReplacement } from "@/lib/text-artifacts"
import {
  getFileName,
  getFileStem,
  joinPath,
  normalizePath,
  relativePath,
  resolvePath,
} from "@/lib/path-utils"
import { useAppStore, type LlmConfig } from "@/stores/app-store"
import { useBackgroundTaskStore } from "@/stores/background-task-store"
import { useDocumentDesensitizationStore } from "@/stores/document-desensitization-store"
import { usePendingPatchStore } from "@/stores/pending-patch-store"
import {
  assertWorkflowRunPermit,
  beginWorkflowRun,
  bindWorkflowRunPermitToAbortSignal,
  finishWorkflowRun,
  type WorkflowRunPermit,
} from "@/lib/workflow-authorization"
import type { Case } from "@/types/case"

export interface DesensitizationTaskInput {
  path: string
  configOverride?: {
    selectedFieldIds?: DesensitizationFieldId[]
    fieldOverrides?: DocumentDesensitizationConfig["fieldOverrides"]
    customFields?: CustomDesensitizationField[]
  }
  outputMode?: "new_draft" | "patch_proposal"
  historyReplacement?: {
    recordId: string
    outputPath?: string
  }
}

export interface TaskProgress {
  phase: "reading" | "redacting" | "organizing" | "saving"
  message: string
  progressRatio: number
}

export interface DesensitizationTaskResult {
  taskId: string
  status: "completed" | "failed"
  outputPath?: string
  historyRecordId?: string
  bytesWritten?: number
  patchId?: string
  replacementCount: number
  fields: Array<{ fieldId: string; matched: number }>
  reviewNotes: ReviewNote[]
  durationMs: number
  summary?: string
  result?: DocumentDesensitizationResult
  warnings?: string[]
  error?: { code: string; message: string }
}

function stripCodeFence(content: string) {
  const trimmed = content.trim()
  const fenced = trimmed.match(/^```(?:json|markdown|md)?\s*([\s\S]*?)\s*```$/i)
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

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value.map((item) => asString(item)).filter(Boolean)
}

function normalizeEntityResponse(payload: Record<string, unknown>): DocumentDesensitizationEntities {
  const companies = Array.isArray(payload.companies)
    ? payload.companies.map((item) => {
      const company = (item ?? {}) as Record<string, unknown>
      return {
        fullName: asString(company.fullName),
        prefix: asString(company.prefix),
        aliases: asStringArray(company.aliases),
      }
    }).filter((company) => company.fullName)
    : []

  const addresses = Array.isArray(payload.addresses)
    ? payload.addresses.map((item) => {
      const address = (item ?? {}) as Record<string, unknown>
      return {
        keyword: asString(address.keyword),
        value: asString(address.value),
      }
    }).filter((address) => address.keyword && address.value)
    : []

  const customMatches = Array.isArray(payload.customMatches)
    ? payload.customMatches.map((item) => {
      const customField = (item ?? {}) as Record<string, unknown>
      const matches = Array.isArray(customField.matches)
        ? customField.matches.map((matchItem) => {
          const match = (matchItem ?? {}) as Record<string, unknown>
          return {
            original: asString(match.original),
            replacement: asString(match.replacement),
          }
        }).filter((match) => match.original)
        : []

      return {
        fieldId: asString(customField.fieldId),
        matches,
      }
    }).filter((field) => field.fieldId && field.matches.length > 0)
    : []

  return {
    persons: asStringArray(payload.persons),
    companies,
    addresses,
    customMatches,
    notes: asString(payload.notes),
    needsHumanReview: asStringArray(payload.needsHumanReview),
  }
}

function parseEntityResponse(response: string): DocumentDesensitizationEntities {
  try {
    return normalizeEntityResponse(parseJsonObject(response))
  } catch {
    throw createAppError(
      "INPUT_TOO_HEAVY",
      "模型返回的实体抽取 JSON 不完整，已停止保存以避免遗漏。",
      { hint: "请缩小一次处理的范围（拆分文件），或换用上下文更长的模型重试。" },
    )
  }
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

  if (signal.aborted) {
    throw createAppError("ABORTED", CANCELLED_MESSAGE)
  }

  if (streamError) {
    throw streamError
  }

  if (finishReason === "length") {
    throw createLlmLengthLimitError()
  }

  return response.trim()
}

function buildDraftBaseName(filePath: string, completedAt: Date) {
  const fileStem = sanitizeFilename(getFileStem(filePath)) || "document"
  const dateStamp = completedAt.toISOString().slice(0, 19).replace(/[-:T]/g, "")
  return `脱敏-${fileStem}-${dateStamp}`
}

async function resolveUniqueDraftPath(casePath: string, baseName: string) {
  for (let index = 0; index < 100; index += 1) {
    const suffix = index === 0 ? "" : `-${index + 1}`
    const candidate = joinPath(casePath, "drafts", `${baseName}${suffix}.md`)
    if (!(await fileExists(candidate))) {
      return candidate
    }
  }

  return joinPath(casePath, "drafts", `${baseName}-${Date.now()}.md`)
}

function getTaskProgressRatio(phase: TaskProgress["phase"]) {
  switch (phase) {
    case "reading":
      return 0.15
    case "redacting":
      return 0.45
    case "organizing":
      return 0.75
    case "saving":
      return 0.9
  }
}

function getDuration(startedAt: number) {
  return Math.max(0, Date.now() - startedAt)
}

function createInitialFieldStats(config: DocumentDesensitizationConfig) {
  const stats = new Map<ReplacementFieldKey, DocumentDesensitizationFieldResult>()

  for (const field of getSelectedDesensitizationFields(config)) {
    stats.set(`preset:${field.id}`, {
      title: field.title,
      count: 0,
      notes: "",
    })
  }

  for (const field of getActiveCustomDesensitizationFields(config)) {
    stats.set(`custom:${field.id}`, {
      title: field.title,
      count: 0,
      notes: "",
    })
  }

  return stats
}

function mergeNotes(...values: string[]) {
  return [...new Set(values.flatMap((value) => (
    value
      .split("；")
      .map((item) => item.trim())
      .filter(Boolean)
  )))].join("；")
}

function applyFieldStatUpdates(
  stats: Map<ReplacementFieldKey, DocumentDesensitizationFieldResult>,
  updates: ReplacementFieldStatUpdate[],
) {
  for (const update of updates) {
    const current = stats.get(update.fieldKey) ?? {
      title: update.title,
      count: 0,
      notes: "",
    }

    stats.set(update.fieldKey, {
      title: current.title || update.title,
      count: current.count + update.count,
      notes: mergeNotes(current.notes, update.notes),
    })
  }
}

function buildSummary(
  fields: DocumentDesensitizationFieldResult[],
  chunkCount: number,
  usedEntityExtraction: boolean,
) {
  const notes = fields
    .flatMap((field) => field.notes.split("；"))
    .map((item) => item.trim())
    .filter(Boolean)
  const summary = ["已完成文档脱敏。"]

  if (usedEntityExtraction) {
    summary.push("语义字段已通过实体抽取后在本地完成替换，原 Markdown 结构保持不变。")
  } else {
    summary.push("已通过本地规则完成所选字段替换。")
  }

  if (chunkCount > 1) {
    summary.push(`大文件已按 ${chunkCount} 个分块顺序处理并合并。`)
  }

  if (notes.length > 0) {
    summary.push(`需复核：${[...new Set(notes)].join("；")}`)
  }

  return summary.join("\n")
}

async function desensitizeDocumentText({
  llmConfig,
  fileLabel,
  documentText,
  config,
  signal,
  onProgress,
  assertRunActive,
}: {
  llmConfig: LlmConfig
  fileLabel: string
  documentText: string
  config: DocumentDesensitizationConfig
  signal: AbortSignal
  onProgress: (progress: TaskProgress) => void
  assertRunActive: () => void
}): Promise<{ result: DocumentDesensitizationResult; chunkCount: number }> {
  const fieldStats = createInitialFieldStats(config)
  const regexResult = applyRegexFields(documentText, config)
  applyFieldStatUpdates(fieldStats, regexResult.fieldStats)

  const chunkSize = getDocumentDesensitizationChunkSize(
    getEffectiveInputTokenBudget(llmConfig),
    regexResult.text,
  )
  const shouldExtractEntities = hasEntityExtractionWork(config)
  const registry = createDocumentDesensitizationRegistry()
  let chunkCount = 1
  const redactedMarkdown = shouldExtractEntities
    ? await runLongDocumentTask({
        text: regexResult.text,
        mode: "ordered-transform",
        chunkOptions: {
          maxChunkChars: chunkSize,
          overlapChars: 0,
          trim: false,
        },
        concurrency: 1,
        signal,
        onChunksReady: (chunks) => {
          chunkCount = Math.max(1, chunks.length)
        },
        processChunk: async (chunk, context) => {
          assertRunActive()
          const chunkLabel = context.totalChunks === 1
            ? ""
            : `（${chunk.index + 1}/${context.totalChunks}）`
          onProgress({
            phase: "redacting",
            message: `正在抽取敏感实体${chunkLabel}...`,
            progressRatio: getTaskProgressRatio("redacting"),
          })
          const response = await collectModelResponse(
            llmConfig,
            buildDocumentDesensitizationEntityMessages(fileLabel, chunk.text, config, {
              chunkIndex: chunk.index + 1,
              chunkTotal: context.totalChunks,
              previouslyIdentified: snapshotDocumentDesensitizationRegistry(
                registry,
                Math.max(1_000, Math.floor(getEffectiveInputTokenBudget(llmConfig) * 0.15)),
              ),
            }),
            context.signal,
          )
          assertRunActive()
          const entities = parseEntityResponse(response)
          onProgress({
            phase: "organizing",
            message: `正在应用本地替换${chunkLabel}...`,
            progressRatio: getTaskProgressRatio("organizing"),
          })
          const localResult = applyLocalEntityReplacements(
            chunk.text,
            entities,
            registry,
            config,
          )
          assertRunActive()
          applyFieldStatUpdates(fieldStats, localResult.fieldStats)
          return localResult.text
        },
        merge: (results) => results.join(""),
      })
    : regexResult.text

  const fields = [...fieldStats.values()]

  return {
    result: {
      redactedMarkdown,
      replacementCount: fields.reduce((sum, field) => sum + field.count, 0),
      fields,
      summary: buildSummary(fields, chunkCount, shouldExtractEntities),
    },
    chunkCount,
  }
}

function buildConfig(input: DesensitizationTaskInput): DocumentDesensitizationConfig {
  const globalConfig = snapshotDocumentDesensitizationConfig(
    useDocumentDesensitizationStore.getState().globalConfig
      ?? DEFAULT_DOCUMENT_DESENSITIZATION_CONFIG,
  )
  return normalizeDocumentDesensitizationConfig({
    ...globalConfig,
    selectedFieldIds: input.configOverride?.selectedFieldIds ?? globalConfig.selectedFieldIds,
    fieldOverrides: input.configOverride?.fieldOverrides ?? globalConfig.fieldOverrides,
    customFields: input.configOverride?.customFields ?? globalConfig.customFields,
  })
}

function hasExplicitConfigOverride(input: DesensitizationTaskInput): boolean {
  return Boolean(
    input.configOverride
    && (
      input.configOverride.selectedFieldIds !== undefined
      || input.configOverride.fieldOverrides !== undefined
      || input.configOverride.customFields !== undefined
    ),
  )
}

function getReviewNotes(fields: DocumentDesensitizationFieldResult[]): ReviewNote[] {
  return fields
    .flatMap((field) =>
      field.notes
        .split("；")
        .map((message) => message.trim())
        .filter(Boolean)
        .map((message) => ({
          severity: "need_review" as const,
          message: `${field.title}：${message}`,
        })),
    )
}

function getCaseForTask(casePath: string): Case {
  const currentCase = useAppStore.getState().currentCase
  if (currentCase?.path === casePath) {
    return currentCase
  }

  return {
    name: getFileName(casePath) || "当前案件",
    path: casePath,
    createdAt: new Date().toISOString(),
  }
}

async function refreshCaseFiles(casePath: string): Promise<void> {
  const appStore = useAppStore.getState()
  appStore.bumpDataVersion()

  if (appStore.currentCase?.path === casePath) {
    appStore.setFileTree(await listDirectory(casePath))
  }
}

function comparablePath(path: string): string {
  return resolvePath(normalizePath(path)).replace(/\/+$/, "")
}

function getRecordOutputPath(record: DocumentDesensitizationHistoryRecord): string | undefined {
  return record.outputFilePath ?? record.result.outputPath
}

interface ValidatedHistoryReplacement {
  record: DocumentDesensitizationHistoryRecord
  sourceFilePath: string
  outputPath?: string
}

async function validateHistoryReplacement(
  casePath: string,
  sourceFilePath: string,
  target: NonNullable<DesensitizationTaskInput["historyReplacement"]>,
): Promise<ValidatedHistoryReplacement> {
  const index = await readDocumentDesensitizationHistory(casePath)
  const record = index.records.find((item) => item.id === target.recordId)
  if (!record) {
    throw new Error("待覆盖的文档脱敏历史记录已不存在。")
  }

  const [validatedSourcePath, validatedRecordSourcePath] = await Promise.all([
    assertWithinCase(sourceFilePath, casePath),
    assertWithinCase(record.sourceFilePath, casePath),
  ])
  if (comparablePath(validatedSourcePath) !== comparablePath(validatedRecordSourcePath)) {
    throw new Error("待覆盖的历史记录与当前源文件不一致，已拒绝重新脱敏。")
  }

  const persistedOutputPath = getRecordOutputPath(record)
  if (!persistedOutputPath) {
    if (target.outputPath) {
      throw new Error("历史记录未保存脱敏草稿路径，不能使用外部路径覆盖。")
    }
    return {
      record,
      sourceFilePath: validatedSourcePath,
    }
  }

  const validatedOutputPath = await assertWithinCase(persistedOutputPath, casePath)
  if (
    target.outputPath
    && comparablePath(target.outputPath) !== comparablePath(persistedOutputPath)
  ) {
    throw new Error("历史记录的脱敏草稿路径已变化，请重新打开该记录后再试。")
  }

  return {
    record,
    sourceFilePath: validatedSourcePath,
    outputPath: validatedOutputPath,
  }
}

function buildHistoryRecord({
  id,
  filePath,
  fileLabel,
  outputPath,
  completedAt,
  durationMs,
  organizedFilePath,
  organizedSourceReused,
  config,
  result,
}: {
  id: string
  filePath: string
  fileLabel: string
  outputPath: string
  completedAt: Date
  durationMs: number
  organizedFilePath: string
  organizedSourceReused: boolean
  config: DocumentDesensitizationConfig
  result: DocumentDesensitizationResult
}): DocumentDesensitizationHistoryRecord {
  const customFieldCount = getActiveCustomDesensitizationFields(config).length
  return {
    id,
    sourceFilePath: filePath,
    sourceFileName: fileLabel,
    outputFilePath: outputPath,
    outputFileName: getFileName(outputPath),
    desensitizedAt: completedAt.toISOString(),
    replacementCount: result.replacementCount,
    fieldCount: config.selectedFieldIds.length + customFieldCount,
    customFieldCount,
    durationMs,
    organizedSourcePath: organizedFilePath,
    organizedSourceReused,
    config: snapshotDocumentDesensitizationConfig(config),
    result,
  }
}

async function commitHistoryReplacement({
  casePath,
  target,
  validated,
  filePath,
  fileLabel,
  completedAt,
  durationMs,
  organizedFilePath,
  organizedSourceReused,
  config,
  result,
  assertRunActive,
}: {
  casePath: string
  target: NonNullable<DesensitizationTaskInput["historyReplacement"]>
  validated: ValidatedHistoryReplacement
  filePath: string
  fileLabel: string
  completedAt: Date
  durationMs: number
  organizedFilePath: string
  organizedSourceReused: boolean
  config: DocumentDesensitizationConfig
  result: DocumentDesensitizationResult
  assertRunActive: () => void
}): Promise<{ record: DocumentDesensitizationHistoryRecord; outputPath: string }> {
  const latest = await validateHistoryReplacement(casePath, filePath, target)
  if (comparablePath(latest.sourceFilePath) !== comparablePath(validated.sourceFilePath)) {
    throw new Error("历史记录的源文件已变化，原结果已保留。")
  }
  if ((latest.outputPath ?? null) !== (validated.outputPath ?? null)) {
    throw new Error("历史记录的脱敏草稿路径已变化，原结果已保留。")
  }

  const outputPath = latest.outputPath ?? await resolveUniqueDraftPath(
    casePath,
    buildDraftBaseName(filePath, completedAt),
  )
  const oldDraftContent = latest.outputPath ? await readFile(latest.outputPath) : null
  const resultWithOutput: DocumentDesensitizationResult = {
    ...result,
    organizedSourcePath: organizedFilePath,
    organizedSourceReused,
    outputPath,
    durationMs,
  }
  const nextRecord = buildHistoryRecord({
    id: target.recordId,
    filePath,
    fileLabel,
    outputPath,
    completedAt,
    durationMs,
    organizedFilePath,
    organizedSourceReused,
    config,
    result: resultWithOutput,
  })

  let draftWritten = false
  let historyWritten = false
  try {
    await writeFile(outputPath, resultWithOutput.redactedMarkdown)
    draftWritten = true
    assertRunActive()
    await replaceDocumentDesensitizationRecord(casePath, target.recordId, nextRecord)
    historyWritten = true
  } catch (error) {
    const rollbackErrors: string[] = []
    if (historyWritten) {
      try {
        await replaceDocumentDesensitizationRecord(casePath, target.recordId, latest.record)
      } catch (rollbackError) {
        rollbackErrors.push(`恢复历史索引失败：${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`)
      }
    }
    if (draftWritten) {
      try {
        if (oldDraftContent === null) {
          await deleteFile(outputPath)
        } else {
          await writeFile(outputPath, oldDraftContent)
        }
      } catch (rollbackError) {
        rollbackErrors.push(`恢复脱敏草稿失败：${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`)
      }
    }

    const detail = error instanceof Error ? error.message : String(error)
    throw new Error([
      `重新脱敏提交失败：${detail}`,
      ...rollbackErrors,
    ].join("；"))
  }

  return { record: nextRecord, outputPath }
}

export async function runDocumentDesensitizationTask(
  input: DesensitizationTaskInput,
  ctx: {
    casePath: string
    llmConfig?: LlmConfig
    abortSignal?: AbortSignal
    onAbortController?: (controller: AbortController) => void
    onSourceText?: (text: string) => void
    onProgress?: (progress: TaskProgress) => void
    conversationId?: string
    messageId?: string
  },
): Promise<DesensitizationTaskResult> {
  const startedAt = Date.now()
  const taskId = `document-desensitization-${startedAt}`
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
  const config = buildConfig(input)
  const filePath = input.path
  const fileLabel = relativePath(currentCase.path, filePath) ?? getFileName(filePath)
  const outputMode = input.outputMode ?? "new_draft"
  const backgroundStore = useBackgroundTaskStore.getState()
  let permit: WorkflowRunPermit | null = null
  let releasePermitAbortBinding: (() => void) | null = null
  let validatedHistoryReplacement: ValidatedHistoryReplacement | null = null

  const updateProgress = (progress: TaskProgress) => {
    ctx.onProgress?.(progress)
    backgroundStore.updateTask(taskId, {
      progress: progress.message,
      progressRatio: progress.progressRatio,
    })
  }

  try {
    permit = beginWorkflowRun("document_desensitization")
    releasePermitAbortBinding = bindWorkflowRunPermitToAbortSignal(permit, signal)
    backgroundStore.addTask({
      id: taskId,
      taskType: "document-desensitization",
      label: `文档脱敏：${fileLabel}`,
      sourceFilePath: filePath,
      startedAt,
      abort: () => controller.abort(),
      open: () => useAppStore.getState().setActiveView("document-desensitization"),
    })

    const configError = validateChatLlmConfig(llmConfig)
    if (configError) {
      throw createAppError("MISSING_CONFIG", configError)
    }

    const globalConfigState = useDocumentDesensitizationStore.getState()
    if (
      !hasExplicitConfigOverride(input)
      && (
        globalConfigState.globalConfigUserId === null
        || globalConfigState.globalConfigSaveStatus === "loading"
      )
    ) {
      throw createAppError("MISSING_CONFIG", "本账号的文档脱敏全局配置仍在加载，请稍后重试。")
    }

    const ruleError = validateDocumentDesensitizationConfig(config)
    if (ruleError) {
      throw createAppError("MISSING_CONFIG", ruleError)
    }

    if (input.historyReplacement) {
      if (outputMode !== "new_draft") {
        throw new Error("历史结果覆盖仅支持脱敏草稿模式。")
      }
      validatedHistoryReplacement = await validateHistoryReplacement(
        currentCase.path,
        filePath,
        input.historyReplacement,
      )
    }

    updateProgress({
      phase: "reading",
      message: "正在准备整理后的文档正文...",
      progressRatio: getTaskProgressRatio("reading"),
    })

    const { organizedMarkdown, organizedFilePath, source } = await extractAndOrganizeDocument({
      currentCase,
      filePath,
      llmConfig,
      ocrConfig: getOcrAvailabilityFromConfig(llmConfig).config,
      signal,
      reuseExisting: true,
      onProgress: (message) => {
        updateProgress({
          phase: "reading",
          message,
          progressRatio: getTaskProgressRatio("reading"),
        })
      },
    })
    assertWorkflowRunPermit(permit, "document_desensitization")
    ctx.onSourceText?.(organizedMarkdown)

    updateProgress({
      phase: "redacting",
      message: "正在按配置执行脱敏...",
      progressRatio: getTaskProgressRatio("redacting"),
    })
    const { result } = await desensitizeDocumentText({
      llmConfig,
      fileLabel,
      documentText: organizedMarkdown,
      config,
      signal,
      onProgress: updateProgress,
      assertRunActive: () => assertWorkflowRunPermit(permit!, "document_desensitization"),
    })
    assertWorkflowRunPermit(permit, "document_desensitization")

    const completedAt = new Date()
    const durationMs = getDuration(startedAt)
    const reviewNotes = getReviewNotes(result.fields)

    if (outputMode === "patch_proposal") {
      assertWorkflowRunPermit(permit, "document_desensitization")
      const baseSha256 = await sha256Text(organizedMarkdown)
      assertWorkflowRunPermit(permit, "document_desensitization")
      const replacements: TextReplacement[] = [
        {
          original: organizedMarkdown,
          replacement: result.redactedMarkdown,
          occurrence: "first",
          reason: "文档脱敏结果",
        },
      ]
      const diff = createUnifiedDiffPreview(fileLabel, organizedMarkdown, result.redactedMarkdown)
      const patchId = usePendingPatchStore.getState().addPendingPatch({
        casePath: currentCase.path,
        conversationId: ctx.conversationId ?? "unknown",
        messageId: ctx.messageId ?? "unknown",
        path: filePath,
        baseSha256,
        replacements,
        summary: result.summary,
        reviewNotes,
        diffPreview: diff.diffPreview,
      })
      assertWorkflowRunPermit(permit, "document_desensitization")
      backgroundStore.updateTask(taskId, {
        status: "done",
        progress: "文档脱敏补丁已生成",
        progressRatio: 1,
      })

      return {
        taskId,
        status: "completed",
        patchId,
        replacementCount: result.replacementCount,
        fields: result.fields.map((field) => ({ fieldId: field.title, matched: field.count })),
        reviewNotes,
        durationMs,
        summary: result.summary,
      }
    }

    updateProgress({
      phase: "saving",
      message: "正在保存脱敏草稿...",
      progressRatio: getTaskProgressRatio("saving"),
    })
    const warnings: string[] = []
    let outputPath: string
    let historyRecordId: string
    let resultWithOutput: DocumentDesensitizationResult

    if (input.historyReplacement) {
      if (!validatedHistoryReplacement) {
        throw new Error("重新脱敏上下文缺失，原结果已保留。")
      }
      assertWorkflowRunPermit(permit, "document_desensitization")
      const committed = await commitHistoryReplacement({
        casePath: currentCase.path,
        target: input.historyReplacement,
        validated: validatedHistoryReplacement,
        filePath,
        fileLabel,
        completedAt,
        durationMs,
        organizedFilePath,
        organizedSourceReused: source === "cache-file",
        config,
        result,
        assertRunActive: () => assertWorkflowRunPermit(permit!, "document_desensitization"),
      })
      outputPath = committed.outputPath
      historyRecordId = committed.record.id
      resultWithOutput = committed.record.result
    } else {
      outputPath = await resolveUniqueDraftPath(
        currentCase.path,
        buildDraftBaseName(filePath, completedAt),
      )
      resultWithOutput = {
        ...result,
        organizedSourcePath: organizedFilePath,
        organizedSourceReused: source === "cache-file",
        outputPath,
        durationMs,
      }
      const record = buildHistoryRecord({
        id: crypto.randomUUID(),
        filePath,
        fileLabel,
        outputPath,
        completedAt,
        durationMs,
        organizedFilePath,
        organizedSourceReused: source === "cache-file",
        config,
        result: resultWithOutput,
      })
      historyRecordId = record.id

      assertWorkflowRunPermit(permit, "document_desensitization")
      let draftWritten = false
      try {
        await writeFile(outputPath, resultWithOutput.redactedMarkdown)
        draftWritten = true
        assertWorkflowRunPermit(permit, "document_desensitization")
        await appendDocumentDesensitizationRecord(currentCase.path, record)
      } catch (historyError) {
        if (draftWritten) {
          await deleteFile(outputPath).catch(() => {})
        }
        throw historyError
      }
    }

    try {
      await refreshCaseFiles(currentCase.path)
    } catch (refreshError) {
      warnings.push(
        `脱敏结果已保存，但材料列表刷新失败：${refreshError instanceof Error ? refreshError.message : String(refreshError)}`,
      )
    }
    backgroundStore.updateTask(taskId, {
      status: "done",
      progress: input.historyReplacement ? "文档已重新脱敏" : "文档脱敏已完成",
      progressRatio: 1,
    })

    return {
      taskId,
      status: "completed",
      outputPath,
      historyRecordId,
      bytesWritten: new TextEncoder().encode(resultWithOutput.redactedMarkdown).length,
      replacementCount: resultWithOutput.replacementCount,
      fields: resultWithOutput.fields.map((field) => ({ fieldId: field.title, matched: field.count })),
      reviewNotes,
      durationMs,
      summary: resultWithOutput.summary,
      result: resultWithOutput,
      ...(warnings.length > 0 ? { warnings } : {}),
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const aborted = controller.signal.aborted
    backgroundStore.updateTask(taskId, aborted
      ? {
          status: "done",
          error: null,
          progress: "文档脱敏已取消",
        }
      : {
          status: "error",
          error: message,
          progress: `文档脱敏失败：${message}`,
        })

    return {
      taskId,
      status: "failed",
      replacementCount: 0,
      fields: [],
      reviewNotes: [],
      durationMs: getDuration(startedAt),
      error: {
        code: aborted || message === "aborted"
          ? "ABORTED"
          : message.includes("MEMBERSHIP_REQUIRED")
            ? "MEMBERSHIP_REQUIRED"
          : message.includes("PERMISSION_DENIED")
            ? "WORKFLOW_NOT_AUTHORIZED"
            : "DOCUMENT_DESENSITIZATION_FAILED",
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
