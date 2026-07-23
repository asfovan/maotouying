import { getEntryEffectivePageNumbers } from "@/lib/evidence-page-numbers"
import {
  analyzeEvidenceSources,
  getEvidenceSourceIssues,
  normalizeEvidencePathForOrdering,
  type EvidenceSourceIssue,
} from "@/lib/evidence-pagination"
import { joinPath } from "@/lib/path-utils"
import type { EvidenceBook, EvidenceTableEntry } from "@/types/evidence"

export interface EvidenceCatalogTarget {
  groupId: string
  entryId: string
}

export interface EvidenceCatalogBlocker extends EvidenceCatalogTarget {
  entryNumber: string
  pending: boolean
  pendingReasons: string[]
  sourceIssues: EvidenceSourceIssue[]
}

export interface EvidenceCatalogReadiness {
  blockers: EvidenceCatalogBlocker[]
  blockingEntryCount: number
  pendingEntryCount: number
  sourceIssueEntryCount: number
  sourceIssues: EvidenceSourceIssue[]
  firstTarget: EvidenceCatalogTarget | null
}

function normalizeText(value: string | undefined) {
  return value?.trim().replace(/\s+/g, " ") ?? ""
}

function normalizeTextList(values: string[]) {
  return values.map(normalizeText).filter(Boolean)
}

export function getEvidenceCatalogPdfPath(casePath: string) {
  return joinPath(casePath, ".zhenguo", "evidence-book-catalog.pdf")
}

export function getEvidenceCatalogSignaturePath(casePath: string) {
  return joinPath(casePath, ".zhenguo", "evidence-book-catalog.signature.json")
}

export function countEvidenceCatalogEntries(book: EvidenceBook) {
  return book.groups.reduce((sum, group) => sum + group.tableEntries.length, 0)
}

export function countEvidenceCatalogMissingPages(book: EvidenceBook) {
  return book.groups.reduce(
    (sum, group) =>
      sum +
      group.tableEntries.filter((entry) => !normalizeText(getEntryEffectivePageNumbers(entry))).length,
    0,
  )
}

function getPendingReasons(entry: EvidenceTableEntry) {
  const reasons: string[] = []
  const name = normalizeText(entry.name)
  const content = normalizeText(entry.content)

  if (!name || name === "待补充") {
    reasons.push("缺少证据名称")
  }
  if (!content) {
    reasons.push("缺少内容及证明对象")
  }
  if (entry.filePaths.length === 0) {
    reasons.push("未绑定证据文件")
  }
  if (entry.isPlaceholder && reasons.length === 0) {
    reasons.push("匹配结果仍标记为待补充")
  }

  return reasons
}

function sourceIssueMatchesEntry(issue: EvidenceSourceIssue, entry: EvidenceTableEntry) {
  const normalizedIssuePath = normalizeEvidencePathForOrdering(issue.filePath)

  return entry.filePaths.some((filePath) => {
    const normalizedEntryPath = normalizeEvidencePathForOrdering(filePath)
    if (normalizedIssuePath && normalizedEntryPath) {
      return normalizedIssuePath === normalizedEntryPath
    }

    return filePath.trim() === issue.filePath.trim()
  })
}

export function analyzeEvidenceCatalogReadiness(
  book: EvidenceBook,
  availablePaths: string[],
): EvidenceCatalogReadiness {
  const sourceIssues = getEvidenceSourceIssues(analyzeEvidenceSources(book, availablePaths))
  const blockers = book.groups.flatMap((group) =>
    group.tableEntries.flatMap((entry) => {
      const pendingReasons = getPendingReasons(entry)
      const pending = entry.isPlaceholder || pendingReasons.length > 0
      const entrySourceIssues = sourceIssues.filter((issue) => sourceIssueMatchesEntry(issue, entry))

      if (!pending && entrySourceIssues.length === 0) {
        return []
      }

      return [{
        groupId: group.id,
        entryId: entry.id,
        entryNumber: entry.number,
        pending,
        pendingReasons,
        sourceIssues: entrySourceIssues,
      } satisfies EvidenceCatalogBlocker]
    }),
  )
  const firstBlocker = blockers.find((blocker) => blocker.pending) ?? blockers[0] ?? null

  return {
    blockers,
    blockingEntryCount: blockers.length,
    pendingEntryCount: blockers.filter((blocker) => blocker.pending).length,
    sourceIssueEntryCount: blockers.filter((blocker) => blocker.sourceIssues.length > 0).length,
    sourceIssues,
    firstTarget: firstBlocker
      ? { groupId: firstBlocker.groupId, entryId: firstBlocker.entryId }
      : null,
  }
}

export function buildEvidenceCatalogSignature(book: EvidenceBook) {
  return JSON.stringify({
    headerLeft: normalizeText(book.headerLeft),
    headerRight: normalizeText(book.headerRight),
    groups: book.groups.map((group) => ({
      groupNumber: group.groupNumber,
      proves: normalizeText(group.proves),
      proofItems: group.proofItems.map((item) => ({
        sequence: item.sequence,
        content: normalizeText(item.content),
      })),
      tableEntries: group.tableEntries.map((entry) => ({
        number: normalizeText(entry.number),
        name: normalizeText(entry.name),
        dates: normalizeTextList(entry.dates),
        content: normalizeText(entry.content),
        pageNumbers: normalizeText(getEntryEffectivePageNumbers(entry)),
      })),
    })),
  })
}
