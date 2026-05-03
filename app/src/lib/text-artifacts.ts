import { createTwoFilesPatch } from "diff"

export type PatchOccurrence = "first" | "all" | number

export interface TextReplacement {
  original: string
  replacement: string
  occurrence?: PatchOccurrence
  reason?: string
}

export interface ReviewNote {
  severity: "info" | "warn" | "need_review"
  message: string
}

export interface ReplacementFailure {
  index: number
  reason: "NOT_FOUND" | "AMBIGUOUS" | "OCCURRENCE_OUT_OF_RANGE"
}

export interface TextReplacementDryRun {
  text: string
  replacementsApplied: number
  replacementsFailed: ReplacementFailure[]
}

const encoder = new TextEncoder()

export function normalizeTextLineEndings(content: string): string {
  return content.replace(/\r\n?/g, "\n")
}

export function getUtf8ByteLength(content: string): number {
  return encoder.encode(content).length
}

export async function sha256Text(content: string): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error("当前运行环境不支持 SHA-256 校验")
  }

  const digest = await globalThis.crypto.subtle.digest("SHA-256", encoder.encode(content))
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
}

function findOccurrences(text: string, needle: string): number[] {
  if (!needle) {
    return []
  }

  const positions: number[] = []
  let fromIndex = 0

  while (fromIndex <= text.length) {
    const index = text.indexOf(needle, fromIndex)
    if (index < 0) {
      break
    }
    positions.push(index)
    fromIndex = index + needle.length
  }

  return positions
}

function replaceAt(text: string, index: number, original: string, replacement: string): string {
  return `${text.slice(0, index)}${replacement}${text.slice(index + original.length)}`
}

export function applyTextReplacements(
  content: string,
  replacements: TextReplacement[],
): TextReplacementDryRun {
  let nextText = content
  let replacementsApplied = 0
  const replacementsFailed: ReplacementFailure[] = []

  replacements.forEach((replacement, index) => {
    const original = replacement.original
    const occurrence = replacement.occurrence ?? "first"
    const positions = findOccurrences(nextText, original)

    if (positions.length === 0) {
      replacementsFailed.push({ index, reason: "NOT_FOUND" })
      return
    }

    if (occurrence === "all") {
      nextText = nextText.split(original).join(replacement.replacement)
      replacementsApplied += 1
      return
    }

    if (occurrence === "first") {
      nextText = replaceAt(nextText, positions[0], original, replacement.replacement)
      replacementsApplied += 1
      return
    }

    if (!Number.isInteger(occurrence) || occurrence < 0) {
      replacementsFailed.push({ index, reason: "AMBIGUOUS" })
      return
    }

    const position = positions[occurrence]
    if (typeof position !== "number") {
      replacementsFailed.push({ index, reason: "OCCURRENCE_OUT_OF_RANGE" })
      return
    }

    nextText = replaceAt(nextText, position, original, replacement.replacement)
    replacementsApplied += 1
  })

  return {
    text: nextText,
    replacementsApplied,
    replacementsFailed,
  }
}

export function createUnifiedDiffPreview(
  filePath: string,
  before: string,
  after: string,
  maxLines = 200,
): {
  diffPreview: string
  diffTotalLines: number
  diffOmittedLines: number
} {
  const diff = createTwoFilesPatch(
    `${filePath} (before)`,
    `${filePath} (after)`,
    before,
    after,
    "",
    "",
    { context: 3 },
  )
  const lines = diff.split("\n")
  const omitted = Math.max(0, lines.length - maxLines)
  const preview = omitted > 0
    ? `${lines.slice(0, maxLines).join("\n")}\n... (${omitted} more lines)`
    : diff

  return {
    diffPreview: preview,
    diffTotalLines: lines.length,
    diffOmittedLines: omitted,
  }
}
