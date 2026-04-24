import type { EvidenceTableEntry } from "@/types/evidence"

export function formatPageNumberList(values: number[]) {
  const pages = Array.from(
    new Set(values.filter((value) => Number.isFinite(value) && value > 0)),
  ).sort((a, b) => a - b)

  if (pages.length === 0) {
    return undefined
  }

  const segments: string[] = []
  let rangeStart = pages[0]!
  let previous = pages[0]!

  for (let index = 1; index < pages.length; index += 1) {
    const current = pages[index]!
    if (current === previous + 1) {
      previous = current
      continue
    }

    segments.push(rangeStart === previous ? `${rangeStart}` : `${rangeStart}-${previous}`)
    rangeStart = current
    previous = current
  }

  segments.push(rangeStart === previous ? `${rangeStart}` : `${rangeStart}-${previous}`)
  return segments.join("、")
}

export function normalizePageNumberText(value: string | undefined) {
  const normalized = value?.trim()
  if (!normalized) {
    return undefined
  }

  const pages: number[] = []
  const tokens = normalized
    .split(/[、,，]+/)
    .map((token) => token.trim())
    .filter(Boolean)

  if (tokens.length === 0) {
    return undefined
  }

  for (const token of tokens) {
    const rangeMatch = token.match(/^(\d+)\s*[-—–－]\s*(\d+)$/)
    if (rangeMatch) {
      const start = Number(rangeMatch[1])
      const end = Number(rangeMatch[2])
      if (!Number.isFinite(start) || !Number.isFinite(end) || start <= 0 || end < start) {
        return normalized
      }

      for (let page = start; page <= end; page += 1) {
        pages.push(page)
      }
      continue
    }

    if (!/^\d+$/.test(token)) {
      return normalized
    }

    pages.push(Number(token))
  }

  return formatPageNumberList(pages) ?? normalized
}

export function getEntryEffectivePageNumbers(
  entry: Pick<EvidenceTableEntry, "pageNumbers" | "manualPageNumbers">,
) {
  return entry.manualPageNumbers?.trim() || entry.pageNumbers?.trim() || undefined
}

export function resolveManualPageNumbersInput(
  value: string | undefined,
  automaticPageNumbers: string | undefined,
) {
  const normalizedInput = normalizePageNumberText(value)
  const normalizedAutomatic = normalizePageNumberText(automaticPageNumbers)

  if (!normalizedInput || normalizedInput === normalizedAutomatic) {
    return undefined
  }

  return normalizedInput
}
