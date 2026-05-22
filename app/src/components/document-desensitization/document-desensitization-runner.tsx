import { useEffect, useRef } from "react"
import { fileExists, listDirectory, writeFile } from "@/commands/fs"
import {
  appendDocumentDesensitizationRecord,
  type DocumentDesensitizationHistoryRecord,
} from "@/lib/document-desensitization-history"
import { extractAndOrganizeDocument } from "@/lib/document-extract-pipeline"
import {
  buildDocumentDesensitizationEntityMessages,
  getActiveCustomDesensitizationFields,
  getSelectedDesensitizationFields,
  validateDocumentDesensitizationConfig,
  type DocumentDesensitizationConfig,
  type DocumentDesensitizationFieldResult,
  type DocumentDesensitizationResult,
} from "@/lib/document-desensitization-prompts"
import {
  createLlmLengthLimitError,
  getDocumentDesensitizationChunkSize,
  splitTextForDesensitization,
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
import { streamChat, type ChatMessage } from "@/lib/llm-client"
import { validateChatLlmConfig } from "@/lib/llm-config"
import { getFileName, getFileStem, joinPath, relativePath } from "@/lib/path-utils"
import { useOcrAvailability } from "@/hooks/use-llm-config-for-ocr"
import { useAppStore, type LlmConfig } from "@/stores/app-store"
import { useBackgroundTaskStore } from "@/stores/background-task-store"
import {
  isDocumentDesensitizingPhase,
  useDocumentDesensitizationStore,
} from "@/stores/document-desensitization-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import { createAppError, toAppError } from "@/lib/app-error"
import type { Case } from "@/types/case"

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
    throw new Error("模型返回的实体抽取 JSON 不完整，已停止保存以避免遗漏。")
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
    throw new Error("aborted")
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

function getTaskProgressRatio(phase: "reading" | "redacting" | "organizing" | "saving") {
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

interface DesensitizeDocumentTextOptions {
  llmConfig: LlmConfig
  fileLabel: string
  documentText: string
  config: DocumentDesensitizationConfig
  signal: AbortSignal
  onProgress: (phase: "redacting" | "organizing", message: string) => void
}

async function desensitizeDocumentText({
  llmConfig,
  fileLabel,
  documentText,
  config,
  signal,
  onProgress,
}: DesensitizeDocumentTextOptions): Promise<{
  result: DocumentDesensitizationResult
  chunkCount: number
}> {
  const fieldStats = createInitialFieldStats(config)
  const regexResult = applyRegexFields(documentText, config)
  applyFieldStatUpdates(fieldStats, regexResult.fieldStats)

  const chunkSize = getDocumentDesensitizationChunkSize(
    llmConfig.maxContextSize,
    regexResult.text,
  )
  const shouldExtractEntities = hasEntityExtractionWork(config)
  const chunks = shouldExtractEntities
    ? splitTextForDesensitization(regexResult.text, chunkSize)
    : [regexResult.text]
  const registry = createDocumentDesensitizationRegistry()
  const outputChunks: string[] = []

  for (const [index, chunk] of chunks.entries()) {
    const chunkIndex = index + 1
    const chunkTotal = chunks.length
    const chunkLabel = chunks.length === 1 ? "" : `（${index + 1}/${chunks.length}）`

    if (!shouldExtractEntities) {
      outputChunks.push(chunk)
      continue
    }

    onProgress("redacting", `正在抽取敏感实体${chunkLabel}...`)
    const response = await collectModelResponse(
      llmConfig,
      buildDocumentDesensitizationEntityMessages(fileLabel, chunk, config, {
        chunkIndex,
        chunkTotal,
        previouslyIdentified: snapshotDocumentDesensitizationRegistry(registry),
      }),
      signal,
    )
    const entities = parseEntityResponse(response)

    onProgress("organizing", `正在应用本地替换${chunkLabel}...`)
    const localResult = applyLocalEntityReplacements(chunk, entities, registry, config)
    applyFieldStatUpdates(fieldStats, localResult.fieldStats)
    outputChunks.push(localResult.text)
  }

  const fields = [...fieldStats.values()]

  return {
    result: {
      redactedMarkdown: outputChunks.join(""),
      replacementCount: fields.reduce((sum, field) => sum + field.count, 0),
      fields,
      summary: buildSummary(fields, chunks.length, shouldExtractEntities),
    },
    chunkCount: chunks.length,
  }
}

export function DocumentDesensitizationRunner() {
  const currentCase = useAppStore((state) => state.currentCase)
  const llmConfig = useAppStore((state) => state.llmConfig)
  const documentDesensitizationFile = useAppStore((state) => state.documentDesensitizationFile)
  const documentDesensitizationRunToken = useAppStore(
    (state) => state.documentDesensitizationRunToken,
  )
  const documentDesensitizationRunPending = useAppStore(
    (state) => state.documentDesensitizationRunPending,
  )
  const consumeDocumentDesensitizationRun = useAppStore(
    (state) => state.consumeDocumentDesensitizationRun,
  )
  const setDocumentDesensitizationFile = useAppStore(
    (state) => state.setDocumentDesensitizationFile,
  )
  const setFileTree = useAppStore((state) => state.setFileTree)
  const bumpDataVersion = useAppStore((state) => state.bumpDataVersion)
  const setActiveView = useAppStore((state) => state.setActiveView)
  const ocrAvailability = useOcrAvailability()
  const addTask = useBackgroundTaskStore((state) => state.addTask)
  const updateTask = useBackgroundTaskStore((state) => state.updateTask)
  const removeTask = useBackgroundTaskStore((state) => state.removeTask)
  const handledRunTokenRef = useRef(0)

  useEffect(() => {
    if (!documentDesensitizationRunPending || !documentDesensitizationFile) {
      return
    }

    if (handledRunTokenRef.current === documentDesensitizationRunToken) {
      return
    }

    handledRunTokenRef.current = documentDesensitizationRunToken
    consumeDocumentDesensitizationRun(documentDesensitizationRunToken)
    void startDesensitization(documentDesensitizationFile)
  }, [documentDesensitizationRunToken]) // eslint-disable-line react-hooks/exhaustive-deps

  async function refreshCaseTree(targetCase: Case) {
    try {
      const tree = await listDirectory(targetCase.path)
      setFileTree(tree)
    } catch {
      // Non-fatal.
    }
  }

  async function startDesensitization(filePath: string) {
    const store = useDocumentDesensitizationStore.getState()

    if (!currentCase) {
      showToast("请先打开案件后再执行文档脱敏", "error")
      return
    }

    if (isDocumentDesensitizingPhase(store.phase)) {
      if (store.documentFilePath) {
        setDocumentDesensitizationFile(store.documentFilePath)
      }
      setActiveView("document-desensitization")
      showToast("当前已有文档脱敏任务正在执行，请先停止后再重试。", "error")
      return
    }

    const currentConfig: DocumentDesensitizationConfig = store.config
    const configError = validateChatLlmConfig(llmConfig)
    if (configError) {
      store.setError(configError)
      showErrorToast(createAppError("MISSING_CONFIG", configError))
      return
    }

    const ruleError = validateDocumentDesensitizationConfig(currentConfig)
    if (ruleError) {
      showErrorToast(createAppError("MISSING_CONFIG", ruleError))
      return
    }

    const controller = new AbortController()
    const startedAt = Date.now()
    const fileLabel = relativePath(currentCase.path, filePath) ?? getFileName(filePath)
    const taskId = `document-desensitization-${startedAt}`

    store.startRun(filePath, controller, startedAt)
    addTask({
      id: taskId,
      taskType: "document-desensitization",
      label: `文档脱敏：${fileLabel}`,
      sourceFilePath: filePath,
      startedAt,
      abort: () => useDocumentDesensitizationStore.getState().cancel(),
      open: () => useAppStore.getState().setActiveView("document-desensitization"),
    })

    const updateProgress = (
      phase: "reading" | "redacting" | "organizing" | "saving",
      message: string,
    ) => {
      useDocumentDesensitizationStore.getState().setPhase(phase)
      useDocumentDesensitizationStore.getState().setProgressMessage(message)
      updateTask(taskId, {
        progress: message,
        progressRatio: getTaskProgressRatio(phase),
      })
    }

    updateProgress("reading", "正在准备整理后的文档正文...")

    try {
      const {
        organizedMarkdown,
        organizedFilePath,
        source: organizedSource,
      } = await extractAndOrganizeDocument({
        currentCase,
        filePath,
        llmConfig,
        ocrConfig: ocrAvailability.config,
        signal: controller.signal,
        reuseExisting: true,
        onProgress: (message) => {
          useDocumentDesensitizationStore.getState().setProgressMessage(message)
          updateTask(taskId, { progress: message, progressRatio: getTaskProgressRatio("reading") })
        },
      })
      useDocumentDesensitizationStore.getState().setSourceText(organizedMarkdown)

      updateProgress("redacting", "正在按配置执行脱敏...")
      const { result: desensitizationResult } = await desensitizeDocumentText({
        llmConfig,
        fileLabel,
        documentText: organizedMarkdown,
        config: currentConfig,
        signal: controller.signal,
        onProgress: (phase, message) => updateProgress(phase, message),
      })
      if (controller.signal.aborted) {
        throw createAppError("ABORTED", "操作已取消。")
      }

      const completedAt = new Date()
      updateProgress("saving", "正在保存脱敏草稿...")
      const outputPath = await resolveUniqueDraftPath(
        currentCase.path,
        buildDraftBaseName(filePath, completedAt),
      )
      const durationMs = getDuration(startedAt)
      const resultWithOutput: DocumentDesensitizationResult = {
        ...desensitizationResult,
        organizedSourcePath: organizedFilePath,
        organizedSourceReused: organizedSource === "cache-file",
        outputPath,
        durationMs,
      }
      if (controller.signal.aborted) {
        throw createAppError("ABORTED", "操作已取消。")
      }
      await writeFile(outputPath, resultWithOutput.redactedMarkdown)
      if (controller.signal.aborted) {
        throw createAppError("ABORTED", "操作已取消。")
      }
      await refreshCaseTree(currentCase)
      bumpDataVersion()

      const customFieldCount = getActiveCustomDesensitizationFields(currentConfig).length
      const record: DocumentDesensitizationHistoryRecord = {
        id: crypto.randomUUID(),
        sourceFilePath: filePath,
        sourceFileName: fileLabel,
        outputFilePath: outputPath,
        outputFileName: getFileName(outputPath),
        desensitizedAt: completedAt.toISOString(),
        replacementCount: resultWithOutput.replacementCount,
        fieldCount: currentConfig.selectedFieldIds.length + customFieldCount,
        customFieldCount,
        durationMs,
        organizedSourcePath: organizedFilePath,
        organizedSourceReused: organizedSource === "cache-file",
        config: currentConfig,
        result: resultWithOutput,
      }

      try {
        await appendDocumentDesensitizationRecord(currentCase.path, record)
      } catch {
        // History persistence is non-fatal; the draft has already been written.
      }

      useDocumentDesensitizationStore.getState().setResult(resultWithOutput, completedAt)
      updateTask(taskId, {
        status: "done",
        progress: "文档脱敏已完成",
        progressRatio: 1,
      })
      showToast(`文档脱敏草稿已生成：${outputPath}`, "success")
      window.setTimeout(() => removeTask(taskId), 5000)
    } catch (desensitizationError) {
      if (controller.signal.aborted) {
        updateTask(taskId, {
          status: "done",
          progress: "已停止文档脱敏",
          progressRatio: 1,
        })
        showToast("已停止文档脱敏", "success")
        window.setTimeout(() => removeTask(taskId), 1000)
        return
      }

      const appError = toAppError(desensitizationError)
      const inlineMessage = appError.hint
        ? `${appError.title}：${appError.detail}（${appError.hint}）`
        : `${appError.title}：${appError.detail}`
      useDocumentDesensitizationStore.getState().setError(inlineMessage)
      updateTask(taskId, {
        status: "error",
        error: inlineMessage,
        progress: `文档脱敏失败：${appError.detail}`,
      })
      showErrorToast(desensitizationError, { operation: "文档脱敏" })
      window.setTimeout(() => removeTask(taskId), 5000)
    }
  }

  return null
}
