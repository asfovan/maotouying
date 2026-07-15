import { getFileName, normalizePath } from "@/lib/path-utils"
import type { EvidenceBook } from "@/types/evidence"

const EVIDENCE_SOURCE_EXTENSIONS = new Set(["pdf", "jpg", "jpeg", "png", "docx"])
const EVIDENCE_PRINTABLE_EXTENSIONS = new Set(["pdf", "jpg", "jpeg", "png"])

export interface EvidencePaginationItem {
  filePath: string
  pageCount: number
  startPage: number
  endPage: number
}

export interface EvidencePaginationResult {
  items: EvidencePaginationItem[]
  pageMap: Record<string, number>
  pageCountMap: Record<string, number>
  totalPages: number
}

export interface EvidenceSourceAnalysis {
  boundPaths: string[]
  availablePaths: string[]
  printablePaths: string[]
  missingPaths: string[]
  unsupportedPaths: string[]
  invalidPaths: string[]
}

export interface EvidenceSourceIssue {
  filePath: string
  reason: string
}

export function getEvidenceSourceExtension(filePath: string) {
  const fileName = getFileName(filePath)
  const lastDot = fileName.lastIndexOf(".")
  return lastDot >= 0 ? fileName.slice(lastDot + 1).toLowerCase() : ""
}

export function isEvidenceSourcePath(filePath: string) {
  return EVIDENCE_SOURCE_EXTENSIONS.has(getEvidenceSourceExtension(filePath))
}

export function isEvidencePrintablePath(filePath: string) {
  return EVIDENCE_PRINTABLE_EXTENSIONS.has(getEvidenceSourceExtension(filePath))
}

export function normalizeEvidencePathForOrdering(filePath: string) {
  const normalized = normalizePath(filePath.trim())
  if (
    !normalized ||
    normalized.includes("\0") ||
    normalized.startsWith("/") ||
    /^[A-Za-z]:/.test(normalized)
  ) {
    return ""
  }

  const segments = normalized.split("/").filter((segment) => segment && segment !== ".")
  if (segments.length === 0 || segments.some((segment) => segment === "..")) {
    return ""
  }

  if (segments[0]?.toLowerCase() === "evidence") {
    segments[0] = "evidence"
    return segments.join("/")
  }

  return `evidence/${segments.join("/")}`
}

export function collectEvidencePathsFromBook(book: EvidenceBook) {
  return book.groups.flatMap((group) => group.tableEntries.flatMap((entry) => entry.filePaths))
}

function normalizeUniqueEvidencePaths(filePaths: string[]) {
  const seen = new Set<string>()
  return filePaths
    .map(normalizeEvidencePathForOrdering)
    .filter((filePath) => {
      if (!filePath || seen.has(filePath)) {
        return false
      }
      seen.add(filePath)
      return true
    })
}

function collectInvalidEvidencePaths(filePaths: string[]) {
  const seen = new Set<string>()
  return filePaths
    .map((filePath) => normalizePath(filePath.trim()))
    .filter((filePath) => {
      if (!filePath || normalizeEvidencePathForOrdering(filePath) || seen.has(filePath)) {
        return false
      }
      seen.add(filePath)
      return true
    })
}

export function analyzeEvidenceSources(
  book: EvidenceBook,
  availablePaths: string[],
): EvidenceSourceAnalysis {
  const referencedPaths = collectEvidencePathsFromBook(book)
  const boundPaths = normalizeUniqueEvidencePaths(referencedPaths)
  const invalidPaths = collectInvalidEvidencePaths(referencedPaths)
  const normalizedAvailablePaths = normalizeUniqueEvidencePaths(availablePaths)
  const availableSet = new Set(normalizedAvailablePaths)
  const boundSet = new Set(boundPaths)

  return {
    boundPaths,
    availablePaths: normalizedAvailablePaths,
    printablePaths: normalizedAvailablePaths.filter(
      (filePath) => boundSet.has(filePath) && isEvidencePrintablePath(filePath),
    ),
    missingPaths: boundPaths.filter((filePath) => !availableSet.has(filePath)),
    unsupportedPaths: boundPaths.filter(
      (filePath) => availableSet.has(filePath) && !isEvidencePrintablePath(filePath),
    ),
    invalidPaths,
  }
}

export function getEvidenceSourceIssues(
  analysis: EvidenceSourceAnalysis,
): EvidenceSourceIssue[] {
  return [
    ...analysis.invalidPaths.map((filePath) => ({
      filePath,
      reason: "引用路径非法或超出 evidence 目录",
    })),
    ...analysis.missingPaths.map((filePath) => ({
      filePath,
      reason: "文件不存在或不可读取",
    })),
    ...analysis.unsupportedPaths.map((filePath) => ({
      filePath,
      reason: "暂不支持直接装册",
    })),
  ]
}

export function collectReferencedAvailableEvidencePaths(book: EvidenceBook, availablePaths: string[]) {
  const referencedSet = new Set(
    collectEvidencePathsFromBook(book)
      .map(normalizeEvidencePathForOrdering)
      .filter(Boolean),
  )
  const seen = new Set<string>()

  return availablePaths
    .map(normalizeEvidencePathForOrdering)
    .filter((filePath) => {
      if (!filePath || !referencedSet.has(filePath) || seen.has(filePath)) {
        return false
      }

      seen.add(filePath)
      return true
    })
}

export function parseEvidenceCluster(filePath: string): { key: string; suffix: number } {
  const name = getFileName(filePath).replace(/\.[^.]+$/, "")
  const matched = name.match(/^(.*?)(\d+)$/)

  return matched && matched[1]
    ? { key: matched[1], suffix: Number.parseInt(matched[2] ?? "0", 10) }
    : { key: name, suffix: 0 }
}

export function compareEvidencePathsByCluster(a: string, b: string) {
  const left = parseEvidenceCluster(a)
  const right = parseEvidenceCluster(b)
  const keyComparison = left.key.localeCompare(right.key, "zh-CN")
  if (keyComparison !== 0) {
    return keyComparison
  }

  if (left.suffix !== right.suffix) {
    return left.suffix - right.suffix
  }

  return getFileName(a).localeCompare(getFileName(b), "zh-CN")
}

export function buildOrderedEvidencePaths(boundPaths: string[], availablePaths: string[]) {
  const availableSet = new Set(availablePaths.map(normalizeEvidencePathForOrdering).filter(Boolean))
  const seen = new Set<string>()
  const orderedPaths: string[] = []

  for (const filePath of boundPaths) {
    const normalized = normalizeEvidencePathForOrdering(filePath)
    if (normalized && availableSet.has(normalized) && !seen.has(normalized)) {
      seen.add(normalized)
      orderedPaths.push(normalized)
    }
  }

  const untrackedPaths = availablePaths
    .map(normalizeEvidencePathForOrdering)
    .filter((filePath) => filePath && !seen.has(filePath))
    .sort(compareEvidencePathsByCluster)

  for (const filePath of untrackedPaths) {
    seen.add(filePath)
    orderedPaths.push(filePath)
  }

  const clusterOrder: string[] = []
  const clusterMap = new Map<string, string[]>()

  for (const filePath of orderedPaths) {
    const { key } = parseEvidenceCluster(filePath)
    if (!clusterMap.has(key)) {
      clusterOrder.push(key)
      clusterMap.set(key, [])
    }
    clusterMap.get(key)?.push(filePath)
  }

  return clusterOrder.flatMap((key) =>
    (clusterMap.get(key) ?? []).sort(compareEvidencePathsByCluster),
  )
}

export function buildEvidencePagination(
  orderedPaths: string[],
  pageCounts: Record<string, number>,
): EvidencePaginationResult {
  const pageMap: Record<string, number> = {}
  const pageCountMap: Record<string, number> = {}
  const items: EvidencePaginationItem[] = []
  let currentPage = 1

  for (const filePath of orderedPaths) {
    const count = Math.max(1, pageCounts[filePath] ?? 1)
    const startPage = currentPage
    const endPage = currentPage + count - 1

    pageMap[filePath] = startPage
    pageCountMap[filePath] = count
    items.push({
      filePath,
      pageCount: count,
      startPage,
      endPage,
    })

    currentPage += count
  }

  return {
    items,
    pageMap,
    pageCountMap,
    totalPages: Math.max(0, currentPage - 1),
  }
}

export function mergeManualPageOrder(
  manualOrder: string[] | null,
  availablePaths: string[],
  boundPaths: string[],
): string[] {
  if (!manualOrder || manualOrder.length === 0) {
    return buildOrderedEvidencePaths(boundPaths, availablePaths)
  }

  const availableSet = new Set(availablePaths.map(normalizeEvidencePathForOrdering))
  const seen = new Set<string>()
  const valid = manualOrder
    .map(normalizeEvidencePathForOrdering)
    .filter((filePath) => {
      if (!filePath || seen.has(filePath) || !availableSet.has(filePath)) {
        return false
      }
      seen.add(filePath)
      return true
    })

  const extras = availablePaths
    .map(normalizeEvidencePathForOrdering)
    .filter((filePath) => filePath && !seen.has(filePath))
    .sort(compareEvidencePathsByCluster)

  return [...valid, ...extras]
}
