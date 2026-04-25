import { getEntryEffectivePageNumbers } from "@/lib/evidence-page-numbers"
import { joinPath } from "@/lib/path-utils"
import type { EvidenceBook } from "@/types/evidence"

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

export function buildEvidenceCatalogSignature(book: EvidenceBook) {
  return JSON.stringify({
    petitioner: normalizeText(book.petitioner),
    caseNumber: normalizeText(book.caseNumber),
    submissionDate: normalizeText(book.submissionDate),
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
