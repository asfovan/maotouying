import type { ToolOutcome, ToolPageRange } from "@/lib/ai-tool-outcome"
import { normalizePathForComparison } from "@/lib/path-utils"

export interface DocumentCoverageSummary {
  path: string
  totalPages?: number
  coveredPageRanges: ToolPageRange[]
  missingPages: number[]
  totalBytes?: number
  coveredByteRanges: ToolByteRange[]
  status: ToolOutcome["status"]
  taskId?: string
  payloadComplete?: boolean
  reuse?: DocumentCoverageReuse
}

/**
 * What a run took from an earlier one. Kept on the coverage entry so a
 * successful resume still leaves a visible trace: the progress messages that
 * announce it are overwritten during the run and gone once it ends.
 */
export interface DocumentCoverageReuse {
  resumedTaskId: string
  analysedWindows: number
  analysedPages: number
  checkpointHitPages?: number
  requestedPages?: number
  ocrBatchTasks?: number
}

export interface ToolByteRange {
  startByte: number
  endByte: number
}

function asPositiveInteger(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined
  const normalized = Math.floor(value)
  return Number.isSafeInteger(normalized) ? normalized : undefined
}

function asNonNegativeInteger(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined
  const normalized = Math.floor(value)
  return Number.isSafeInteger(normalized) ? normalized : undefined
}

function mergeRanges(ranges: readonly ToolPageRange[]): ToolPageRange[] {
  const sorted = ranges
    .filter((range) => range.startPage > 0 && range.endPage >= range.startPage)
    .map((range) => ({ ...range }))
    .sort((left, right) => left.startPage - right.startPage || left.endPage - right.endPage)
  const merged: ToolPageRange[] = []
  for (const range of sorted) {
    const previous = merged.at(-1)
    if (!previous || range.startPage > previous.endPage + 1) {
      merged.push({ ...range })
      continue
    }
    previous.endPage = Math.max(previous.endPage, range.endPage)
  }
  return merged
}

function pageIsCovered(page: number, ranges: readonly ToolPageRange[]): boolean {
  return ranges.some((range) => page >= range.startPage && page <= range.endPage)
}

function mergeByteRanges(ranges: readonly ToolByteRange[]): ToolByteRange[] {
  const sorted = ranges
    .filter((range) => range.startByte >= 0 && range.endByte >= range.startByte)
    .map((range) => ({ ...range }))
    .sort((left, right) => left.startByte - right.startByte || left.endByte - right.endByte)
  const merged: ToolByteRange[] = []
  for (const range of sorted) {
    const previous = merged.at(-1)
    if (!previous || range.startByte > previous.endByte) {
      merged.push({ ...range })
      continue
    }
    previous.endByte = Math.max(previous.endByte, range.endByte)
  }
  return merged
}

export function countCoveredBytes(ranges: readonly ToolByteRange[]): number {
  return mergeByteRanges(ranges).reduce(
    (total, range) => total + range.endByte - range.startByte,
    0,
  )
}

function normalizeCoverageReuse(value: unknown): DocumentCoverageReuse | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const resumedTaskId = typeof record.resumedTaskId === "string"
    ? record.resumedTaskId.trim().slice(0, 512)
    : ""
  if (!resumedTaskId) return undefined
  const asCount = (candidate: unknown) => (
    typeof candidate === "number" && Number.isFinite(candidate) && candidate >= 0
      ? Math.floor(candidate)
      : undefined
  )
  return {
    resumedTaskId,
    analysedWindows: asCount(record.analysedWindows) ?? 0,
    analysedPages: asCount(record.analysedPages) ?? 0,
    ...(asCount(record.checkpointHitPages) !== undefined
      ? { checkpointHitPages: asCount(record.checkpointHitPages) }
      : {}),
    ...(asCount(record.requestedPages) !== undefined
      ? { requestedPages: asCount(record.requestedPages) }
      : {}),
    ...(asCount(record.ocrBatchTasks) !== undefined
      ? { ocrBatchTasks: asCount(record.ocrBatchTasks) }
      : {}),
  }
}

export function normalizeDocumentCoverageSummaries(
  value: unknown,
): DocumentCoverageSummary[] {
  if (!Array.isArray(value)) return []

  return value.slice(0, 100).flatMap((candidate) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return []
    const record = candidate as Record<string, unknown>
    const path = typeof record.path === "string" ? record.path.trim().slice(0, 4_096) : ""
    const status = record.status
    if (
      !path
      || (status !== "completed" && status !== "partial" && status !== "failed" && status !== "cancelled")
    ) {
      return []
    }

    const totalPages = asPositiveInteger(record.totalPages)
    const totalBytes = asNonNegativeInteger(record.totalBytes)
    const rawRanges = Array.isArray(record.coveredPageRanges)
      ? record.coveredPageRanges.slice(0, 10_000)
      : []
    const coveredPageRanges = mergeRanges(rawRanges.flatMap((range) => {
      if (!range || typeof range !== "object" || Array.isArray(range)) return []
      const typedRange = range as Record<string, unknown>
      const startPage = asPositiveInteger(typedRange.startPage)
      const rawEndPage = asPositiveInteger(typedRange.endPage)
      if (!startPage || !rawEndPage || rawEndPage < startPage) return []
      if (totalPages && startPage > totalPages) return []
      return [{
        startPage,
        endPage: totalPages ? Math.min(rawEndPage, totalPages) : rawEndPage,
      }]
    }))
    const missingPages = [...new Set(
      (Array.isArray(record.missingPages) ? record.missingPages.slice(0, 50_000) : [])
        .map(asPositiveInteger)
        .filter((page): page is number => Boolean(
          page
          && (!totalPages || page <= totalPages)
          && !pageIsCovered(page, coveredPageRanges),
        )),
    )].sort((left, right) => left - right)
    const rawByteRanges = Array.isArray(record.coveredByteRanges)
      ? record.coveredByteRanges.slice(0, 10_000)
      : []
    const coveredByteRanges = mergeByteRanges(rawByteRanges.flatMap((range) => {
      if (!range || typeof range !== "object" || Array.isArray(range)) return []
      const typedRange = range as Record<string, unknown>
      const startByte = asNonNegativeInteger(typedRange.startByte)
      const rawEndByte = asNonNegativeInteger(typedRange.endByte)
      if (startByte === undefined || rawEndByte === undefined || rawEndByte < startByte) return []
      if (totalBytes !== undefined && startByte > totalBytes) return []
      return [{
        startByte,
        endByte: totalBytes !== undefined ? Math.min(rawEndByte, totalBytes) : rawEndByte,
      }]
    }))

    if (
      !totalPages
      && coveredPageRanges.length === 0
      && missingPages.length === 0
      && totalBytes === undefined
      && coveredByteRanges.length === 0
    ) return []

    return [{
      path,
      ...(totalPages ? { totalPages } : {}),
      coveredPageRanges,
      missingPages,
      ...(totalBytes !== undefined ? { totalBytes } : {}),
      coveredByteRanges,
      status,
      ...(typeof record.taskId === "string" && record.taskId.trim()
        ? { taskId: record.taskId.trim().slice(0, 512) }
        : {}),
      ...(typeof record.payloadComplete === "boolean"
        ? { payloadComplete: record.payloadComplete }
        : {}),
      ...(normalizeCoverageReuse(record.reuse)
        ? { reuse: normalizeCoverageReuse(record.reuse) }
        : {}),
    }]
  })
}

export function countCoveredPages(ranges: readonly ToolPageRange[]): number {
  return mergeRanges(ranges).reduce(
    (total, range) => total + range.endPage - range.startPage + 1,
    0,
  )
}

function buildCoverageReuse(outcome: ToolOutcome): DocumentCoverageReuse | undefined {
  const diagnostics = outcome.diagnostics
  if (!diagnostics?.resumedTaskId) return undefined
  return {
    resumedTaskId: diagnostics.resumedTaskId,
    analysedWindows: diagnostics.resumedAnalysedWindows ?? 0,
    analysedPages: diagnostics.resumedAnalysedPages ?? 0,
    ...(typeof diagnostics.checkpointHitPages === "number"
      ? { checkpointHitPages: diagnostics.checkpointHitPages }
      : {}),
    ...(typeof diagnostics.requestedPages === "number"
      ? { requestedPages: diagnostics.requestedPages }
      : {}),
    ...(typeof diagnostics.ocrBatchTasks === "number"
      ? { ocrBatchTasks: diagnostics.ocrBatchTasks }
      : {}),
  }
}

export function mergeDocumentCoverage(
  current: readonly DocumentCoverageSummary[],
  outcome: ToolOutcome | undefined,
): DocumentCoverageSummary[] {
  if (!outcome?.path) return [...current]
  const ranges = outcome.coveredPageRanges ?? (
    outcome.startPage && outcome.endPage && outcome.status === "completed"
      ? [{ startPage: outcome.startPage, endPage: outcome.endPage }]
      : []
  )
  const byteRanges = typeof outcome.startByte === "number" && typeof outcome.endByte === "number"
    ? [{ startByte: outcome.startByte, endByte: outcome.endByte }]
    : []
  const reuse = buildCoverageReuse(outcome)
  if (
    ranges.length === 0
    && !outcome.totalPages
    && !(outcome.missingPages?.length)
    && byteRanges.length === 0
    && typeof outcome.totalBytes !== "number"
    && !reuse
  ) {
    return [...current]
  }

  const key = normalizePathForComparison(outcome.path)
  const previousIndex = current.findIndex(
    (entry) => normalizePathForComparison(entry.path) === key,
  )
  const previous = previousIndex >= 0 ? current[previousIndex] : undefined
  const coveredPageRanges = mergeRanges([
    ...(previous?.coveredPageRanges ?? []),
    ...ranges,
  ])
  const missingPages = [...new Set([
    ...(previous?.missingPages ?? []),
    ...(outcome.missingPages ?? []),
  ])]
    .filter((page) => !pageIsCovered(page, coveredPageRanges))
    .sort((left, right) => left - right)
  const coveredByteRanges = mergeByteRanges([
    ...(previous?.coveredByteRanges ?? []),
    ...byteRanges,
  ])
  const totalPages = Math.max(previous?.totalPages ?? 0, outcome.totalPages ?? 0) || undefined
  const totalBytes = Math.max(previous?.totalBytes ?? 0, outcome.totalBytes ?? 0)
  const hasByteTotal = typeof previous?.totalBytes === "number" || typeof outcome.totalBytes === "number"
  const pagesFullyCovered = Boolean(
    totalPages && missingPages.length === 0 && countCoveredPages(coveredPageRanges) >= totalPages,
  )
  const bytesFullyCovered = hasByteTotal && countCoveredBytes(coveredByteRanges) >= totalBytes
  const hasCoverageDimension = Boolean(totalPages || hasByteTotal)
  const fullyCovered = hasCoverageDimension
    && (!totalPages || pagesFullyCovered)
    && (!hasByteTotal || bytesFullyCovered)
  const status = fullyCovered
    ? "completed"
    : outcome.status === "failed" || previous?.status === "failed"
      ? "failed"
      : outcome.status === "cancelled" || previous?.status === "cancelled"
        ? "cancelled"
        : outcome.status === "partial" || previous?.status === "partial"
          ? "partial"
          : "completed"
  const next: DocumentCoverageSummary = {
    path: outcome.path,
    ...(totalPages ? { totalPages } : {}),
    coveredPageRanges,
    missingPages,
    ...(hasByteTotal ? { totalBytes } : {}),
    coveredByteRanges,
    status,
    ...(outcome.taskId || previous?.taskId ? { taskId: outcome.taskId ?? previous?.taskId } : {}),
    ...(outcome.payloadComplete === false || previous?.payloadComplete === false
      ? { payloadComplete: false }
      : outcome.payloadComplete === true || previous?.payloadComplete === true
        ? { payloadComplete: true }
        : {}),
    ...(reuse ?? previous?.reuse ? { reuse: reuse ?? previous?.reuse } : {}),
  }

  if (previousIndex < 0) return [...current, next]
  return current.map((entry, index) => index === previousIndex ? next : entry)
}

export function getRenderableDocumentCoverage(
  coverage: readonly DocumentCoverageSummary[],
): DocumentCoverageSummary[] {
  return coverage.filter((entry) => {
    const unknownTotalWithCoverage = typeof entry.totalPages !== "number"
      && typeof entry.totalBytes !== "number"
      && (entry.coveredPageRanges.length > 0 || entry.coveredByteRanges.length > 0)
    const pagesIncomplete = typeof entry.totalPages === "number"
      && countCoveredPages(entry.coveredPageRanges) < entry.totalPages
    const bytesIncomplete = typeof entry.totalBytes === "number"
      && countCoveredBytes(entry.coveredByteRanges) < entry.totalBytes
    return unknownTotalWithCoverage
      || entry.missingPages.length > 0
      || pagesIncomplete
      || bytesIncomplete
      || entry.status !== "completed"
      || entry.payloadComplete === false
      // A resume that succeeded is exactly the case the reader cannot verify
      // any other way, so it is worth a card even when coverage is complete.
      || Boolean(entry.reuse)
  })
}

export function formatPageRanges(ranges: readonly ToolPageRange[]): string {
  return mergeRanges(ranges)
    .map((range) => range.startPage === range.endPage
      ? `第 ${range.startPage} 页`
      : `第 ${range.startPage}-${range.endPage} 页`)
    .join("、")
}

export function formatByteRanges(ranges: readonly ToolByteRange[]): string {
  return mergeByteRanges(ranges)
    .map((range) => `字节 ${range.startByte}-${range.endByte}`)
    .join("、")
}
