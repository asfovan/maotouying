export type ToolOutcomeStatus = "completed" | "partial" | "failed" | "cancelled"

export type ToolRecoveryAction = "none" | "resume" | "preprocess_then_resume"

export type ToolFailureKind =
  | "ocr_incomplete"
  | "analysis_incomplete"
  | "budget_exhausted"
  | "cancelled"
  | "unknown"

export interface ToolPageRange {
  startPage: number
  endPage: number
}

export interface ToolOutcome {
  status: ToolOutcomeStatus
  recoveryAction: ToolRecoveryAction
  failureKind?: ToolFailureKind
  scope?: "file" | "directory" | "case"
  taskId?: string
  path?: string
  startPage?: number
  endPage?: number
  totalPages?: number
  completedPages?: number
  coveredPageRanges?: ToolPageRange[]
  missingPages?: number[]
  startByte?: number
  endByte?: number
  totalBytes?: number
  payloadComplete?: boolean
  completedFiles?: number
  failedFiles?: number
  pendingFiles?: number
  canResume?: boolean
  hint?: string
  diagnostics?: ToolOutcomeDiagnostics
}

export interface ToolOutcomeDiagnostics {
  /**
   * Set when a run continued an existing task rather than starting over.
   * Progress messages are overwritten as a run proceeds and disappear once it
   * finishes, so a resume that is only announced there is indistinguishable
   * from a restart afterwards.
   */
  resumedTaskId?: string
  resumedAnalysedWindows?: number
  resumedAnalysedPages?: number
  checkpointHitPages?: number
  requestedPages?: number
  ocrBatchTasks?: number
  ocrPagesPersisted?: number
  boundaryCompleteBatches?: number
  boundaryIncompleteBatches?: number
  singlePageRetryAttempts?: number
  singlePageRetrySuccesses?: number
  pdfPreparationReadDurationMs?: number
  pdfWindowReadDurationMs?: number
  pdfWindowAnalysisDurationMs?: number
  pdfWindowPhaseDurationMs?: number
  pdfWindowMaxConcurrency?: number
  pdfReduceDurationMs?: number
  llmRequestCount?: number
  llmRequestDurationMs?: number
  resultTruncated?: boolean
  resultOriginalBytes?: number
  resultStoredBytes?: number
}

export interface ToolExecutionResponse {
  content: string
  outcome?: ToolOutcome
}

const TOOL_OUTCOME_ERROR_FIELD = "__maotouyingToolOutcome"

export function attachToolOutcomeToError(error: unknown, outcome: ToolOutcome): unknown {
  if (error && typeof error === "object") {
    try {
      Object.defineProperty(error, TOOL_OUTCOME_ERROR_FIELD, {
        configurable: true,
        enumerable: false,
        value: outcome,
      })
      return error
    } catch {
      // Some host errors are non-extensible; preserve their message in a wrapper.
    }
  }
  const wrapped = new Error(String(error))
  Object.defineProperty(wrapped, TOOL_OUTCOME_ERROR_FIELD, {
    configurable: true,
    enumerable: false,
    value: outcome,
  })
  return wrapped
}

export function getToolOutcomeFromError(error: unknown): ToolOutcome | undefined {
  if (!error || typeof error !== "object") return undefined
  return normalizeToolOutcome((error as Record<string, unknown>)[TOOL_OUTCOME_ERROR_FIELD])
}

function asNonNegativeInteger(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined
  const normalized = Math.floor(value)
  return Number.isSafeInteger(normalized) ? normalized : undefined
}

function asPositiveInteger(value: unknown): number | undefined {
  const normalized = asNonNegativeInteger(value)
  return normalized && normalized > 0 ? normalized : undefined
}

function normalizePageList(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined
  const pages = [...new Set(value.slice(0, 50_000)
    .map(asPositiveInteger)
    .filter((page): page is number => page !== undefined))]
    .sort((left, right) => left - right)
  return pages.length > 0 ? pages : undefined
}

function normalizePageRanges(value: unknown): ToolPageRange[] | undefined {
  if (!Array.isArray(value)) return undefined
  const ranges = value.slice(0, 10_000).flatMap((candidate) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return []
    const record = candidate as Record<string, unknown>
    const startPage = asPositiveInteger(record.startPage)
    const endPage = asPositiveInteger(record.endPage)
    return startPage && endPage && endPage >= startPage
      ? [{ startPage, endPage }]
      : []
  })
  return ranges.length > 0 ? ranges : undefined
}

function normalizeToolOutcomeDiagnostics(value: unknown): ToolOutcomeDiagnostics | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const numericFields: Array<
    Exclude<keyof ToolOutcomeDiagnostics, "resultTruncated" | "resumedTaskId">
  > = [
    "resumedAnalysedWindows",
    "resumedAnalysedPages",
    "checkpointHitPages",
    "requestedPages",
    "ocrBatchTasks",
    "ocrPagesPersisted",
    "boundaryCompleteBatches",
    "boundaryIncompleteBatches",
    "singlePageRetryAttempts",
    "singlePageRetrySuccesses",
    "pdfPreparationReadDurationMs",
    "pdfWindowReadDurationMs",
    "pdfWindowAnalysisDurationMs",
    "pdfWindowPhaseDurationMs",
    "pdfWindowMaxConcurrency",
    "pdfReduceDurationMs",
    "llmRequestCount",
    "llmRequestDurationMs",
    "resultOriginalBytes",
    "resultStoredBytes",
  ]
  const diagnostics: ToolOutcomeDiagnostics = {}
  for (const field of numericFields) {
    const normalized = asNonNegativeInteger(record[field])
    if (normalized !== undefined) diagnostics[field] = normalized
  }
  if (typeof record.resultTruncated === "boolean") {
    diagnostics.resultTruncated = record.resultTruncated
  }
  if (typeof record.resumedTaskId === "string" && record.resumedTaskId.trim()) {
    diagnostics.resumedTaskId = record.resumedTaskId.trim().slice(0, 512)
  }
  return Object.keys(diagnostics).length > 0 ? diagnostics : undefined
}

export function normalizeToolOutcome(value: unknown): ToolOutcome | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const status = record.status
  if (
    status !== "completed"
    && status !== "partial"
    && status !== "failed"
    && status !== "cancelled"
  ) {
    return undefined
  }
  const recoveryAction = record.recoveryAction === "resume"
    || record.recoveryAction === "preprocess_then_resume"
    || record.recoveryAction === "none"
    ? record.recoveryAction
    : "none"
  const failureKind = record.failureKind === "ocr_incomplete"
    || record.failureKind === "analysis_incomplete"
    || record.failureKind === "budget_exhausted"
    || record.failureKind === "cancelled"
    || record.failureKind === "unknown"
    ? record.failureKind
    : undefined
  const scope = record.scope === "file" || record.scope === "directory" || record.scope === "case"
    ? record.scope
    : undefined
  const diagnostics = normalizeToolOutcomeDiagnostics(record.diagnostics)

  return {
    status,
    recoveryAction,
    ...(failureKind ? { failureKind } : {}),
    ...(scope ? { scope } : {}),
    ...(typeof record.taskId === "string" && record.taskId.trim()
      ? { taskId: record.taskId.trim().slice(0, 512) }
      : {}),
    ...(typeof record.path === "string" && record.path.trim()
      ? { path: record.path.trim().slice(0, 4_096) }
      : {}),
    ...(asPositiveInteger(record.startPage) !== undefined
      ? { startPage: asPositiveInteger(record.startPage) }
      : {}),
    ...(asPositiveInteger(record.endPage) !== undefined
      ? { endPage: asPositiveInteger(record.endPage) }
      : {}),
    ...(asPositiveInteger(record.totalPages) !== undefined
      ? { totalPages: asPositiveInteger(record.totalPages) }
      : {}),
    ...(asNonNegativeInteger(record.completedPages) !== undefined
      ? { completedPages: asNonNegativeInteger(record.completedPages) }
      : {}),
    ...(normalizePageRanges(record.coveredPageRanges)
      ? { coveredPageRanges: normalizePageRanges(record.coveredPageRanges) }
      : {}),
    ...(normalizePageList(record.missingPages)
      ? { missingPages: normalizePageList(record.missingPages) }
      : {}),
    ...(asNonNegativeInteger(record.startByte) !== undefined
      ? { startByte: asNonNegativeInteger(record.startByte) }
      : {}),
    ...(asNonNegativeInteger(record.endByte) !== undefined
      ? { endByte: asNonNegativeInteger(record.endByte) }
      : {}),
    ...(asNonNegativeInteger(record.totalBytes) !== undefined
      ? { totalBytes: asNonNegativeInteger(record.totalBytes) }
      : {}),
    ...(typeof record.payloadComplete === "boolean"
      ? { payloadComplete: record.payloadComplete }
      : {}),
    ...(asNonNegativeInteger(record.completedFiles) !== undefined
      ? { completedFiles: asNonNegativeInteger(record.completedFiles) }
      : {}),
    ...(asNonNegativeInteger(record.failedFiles) !== undefined
      ? { failedFiles: asNonNegativeInteger(record.failedFiles) }
      : {}),
    ...(asNonNegativeInteger(record.pendingFiles) !== undefined
      ? { pendingFiles: asNonNegativeInteger(record.pendingFiles) }
      : {}),
    ...(typeof record.canResume === "boolean" ? { canResume: record.canResume } : {}),
    ...(typeof record.hint === "string" && record.hint.trim()
      ? { hint: record.hint.trim().slice(0, 2_000) }
      : {}),
    ...(diagnostics ? { diagnostics } : {}),
  } as ToolOutcome
}

function parseJsonObject(content: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(content) as unknown
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null
  } catch {
    return null
  }
}

function parseMissingPages(content: string): number[] | undefined {
  const match = content.match(/缺失页[：:]\s*([0-9、,，\s-]+)/)
  if (!match?.[1]) return undefined
  const pages = new Set<number>()
  const tokenPattern = /(\d+)(?:\s*-\s*(\d+))?/g
  for (const token of match[1].matchAll(tokenPattern)) {
    const startPage = Number.parseInt(token[1]!, 10)
    const parsedEndPage = token[2] ? Number.parseInt(token[2], 10) : startPage
    if (!Number.isFinite(startPage) || !Number.isFinite(parsedEndPage) || startPage <= 0) continue
    const endPage = Math.max(startPage, parsedEndPage)
    for (let page = startPage; page <= endPage && pages.size < 50_000; page += 1) {
      pages.add(page)
    }
  }
  return pages.size > 0 ? [...pages].sort((left, right) => left - right) : undefined
}

export function pageRangesExcluding(
  startPage: number,
  endPage: number,
  missingPages: readonly number[] = [],
): ToolPageRange[] {
  if (startPage <= 0 || endPage < startPage) return []
  const missing = new Set(missingPages)
  const ranges: ToolPageRange[] = []
  let rangeStart: number | null = null
  for (let page = startPage; page <= endPage; page += 1) {
    if (missing.has(page)) {
      if (rangeStart !== null) {
        ranges.push({ startPage: rangeStart, endPage: page - 1 })
        rangeStart = null
      }
      continue
    }
    rangeStart ??= page
  }
  if (rangeStart !== null) {
    ranges.push({ startPage: rangeStart, endPage })
  }
  return ranges
}

function inferReadFileOutcome(
  args: Record<string, unknown> | undefined,
  content: string,
): ToolOutcome {
  const path = typeof args?.path === "string" ? args.path : undefined
  const pageHeader = content.match(/\[PDF 共\s*(\d+)\s*页，本次读取第\s*(\d+)\s*-\s*(\d+)\s*页\]/)
  const extractionStatus = content.match(/\[正文提取状态[：:]\s*(complete|partial)/i)?.[1]?.toLowerCase()
  if (pageHeader) {
    const totalPages = Number.parseInt(pageHeader[1]!, 10)
    const startPage = Number.parseInt(pageHeader[2]!, 10)
    const endPage = Number.parseInt(pageHeader[3]!, 10)
    const parsedMissingPages = parseMissingPages(content)
    const partial = extractionStatus !== "complete"
    // A partial result without a machine-readable missing-page list does not
    // prove that any particular page was extracted. Treat it as zero known
    // coverage instead of optimistically crediting the entire requested range.
    const coveredPageRanges = partial
      ? parsedMissingPages
        ? pageRangesExcluding(startPage, endPage, parsedMissingPages)
        : []
      : [{ startPage, endPage }]
    return {
      status: partial ? "partial" : "completed",
      recoveryAction: partial ? "preprocess_then_resume" : "none",
      ...(partial ? { failureKind: "ocr_incomplete" as const } : {}),
      scope: "file",
      ...(path ? { path } : {}),
      startPage,
      endPage,
      totalPages,
      completedPages: coveredPageRanges.reduce(
        (total, range) => total + range.endPage - range.startPage + 1,
        0,
      ),
      coveredPageRanges,
      ...(parsedMissingPages ? { missingPages: parsedMissingPages } : {}),
    }
  }

  const partial = /\[正文提取状态[：:]\s*partial/i.test(content)
  return {
    status: partial ? "partial" : "completed",
    recoveryAction: partial ? "preprocess_then_resume" : "none",
    ...(partial ? { failureKind: "ocr_incomplete" as const } : {}),
    scope: "file",
    ...(path ? { path } : {}),
    ...(parseMissingPages(content) ? { missingPages: parseMissingPages(content) } : {}),
  }
}

export function inferToolOutcome(
  toolName: string,
  args: Record<string, unknown> | undefined,
  content: string,
): ToolOutcome {
  const parsed = parseJsonObject(content)
  if (parsed?.error) {
    const errorText = typeof parsed.error === "string"
      ? parsed.error
      : JSON.stringify(parsed.error)
    const cancelled = /aborted|cancelled|操作已取消/i.test(errorText)
    return {
      status: cancelled ? "cancelled" : "failed",
      recoveryAction: "none",
      failureKind: cancelled ? "cancelled" : "unknown",
      ...(typeof args?.path === "string" ? { path: args.path } : {}),
    }
  }

  if (toolName === "read_file") {
    return inferReadFileOutcome(args, content)
  }

  if (toolName === "run_batch_analysis" && parsed) {
    const status = parsed.status === "completed" ? "completed" : "partial"
    const failedFiles = asNonNegativeInteger(parsed.failedFiles) ?? 0
    const pendingFiles = asNonNegativeInteger(parsed.pendingFiles) ?? 0
    const failedText = Array.isArray(parsed.failed)
      ? parsed.failed.map((item) => JSON.stringify(item)).join("\n")
      : ""
    const ocrIncomplete = /OCR|PDF.*(?:缺失|未完整|页边界)/i.test(failedText)
    const recoveryAction: ToolRecoveryAction = status === "completed"
      ? "none"
      : failedFiles > 0
        ? "preprocess_then_resume"
        : "resume"
    const diagnostics = normalizeToolOutcomeDiagnostics(parsed.diagnostics)
    return {
      status,
      recoveryAction,
      ...(status === "partial"
        ? { failureKind: ocrIncomplete ? "ocr_incomplete" as const : "analysis_incomplete" as const }
        : {}),
      ...(args?.scope === "file" || args?.scope === "directory" || args?.scope === "case"
        ? { scope: args.scope }
        : {}),
      ...(typeof parsed.taskId === "string" ? { taskId: parsed.taskId } : {}),
      ...(typeof args?.path === "string" ? { path: args.path } : {}),
      ...(asNonNegativeInteger(parsed.completedFiles) !== undefined
        ? { completedFiles: asNonNegativeInteger(parsed.completedFiles) }
        : {}),
      failedFiles,
      pendingFiles,
      canResume: parsed.canResume === true,
      ...(failedText ? { hint: failedText.slice(0, 1_000) } : {}),
      ...(diagnostics ? { diagnostics } : {}),
    } as ToolOutcome
  }

  return {
    status: "completed",
    recoveryAction: "none",
    ...(typeof args?.path === "string" ? { path: args.path } : {}),
  }
}

export function normalizeToolExecutionResponse(
  value: string | ToolExecutionResponse,
  toolName: string,
  args?: Record<string, unknown>,
): ToolExecutionResponse {
  if (typeof value === "string") {
    return {
      content: value,
      outcome: inferToolOutcome(toolName, args, value),
    }
  }
  const outcome = normalizeToolOutcome(value.outcome)
    ?? inferToolOutcome(toolName, args, value.content)
  return { content: value.content, outcome }
}
