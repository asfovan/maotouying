import type {
  DocumentDesensitizationFieldResult,
  DocumentDesensitizationResult,
} from "@/lib/document-desensitization-prompts"

export const DOCUMENT_DESENSITIZATION_LENGTH_LIMIT_MESSAGE =
  "模型输出达到长度限制，当前分块可能不完整。已停止保存，请缩小分块后重试。"

const DEFAULT_MAX_CHUNK_CHARS = 12000
const MIN_CHUNK_CHARS = 3000
const CHUNK_CONTEXT_RATIO = 10

export function createLlmLengthLimitError(): Error {
  return new Error(DOCUMENT_DESENSITIZATION_LENGTH_LIMIT_MESSAGE)
}

export function isLlmLengthLimitError(error: unknown): boolean {
  return (
    error instanceof Error
    && error.message === DOCUMENT_DESENSITIZATION_LENGTH_LIMIT_MESSAGE
  )
}

export function getDocumentDesensitizationChunkSize(maxContextSize: number): number {
  if (!Number.isFinite(maxContextSize) || maxContextSize <= 0) {
    return DEFAULT_MAX_CHUNK_CHARS
  }

  return Math.max(
    MIN_CHUNK_CHARS,
    Math.min(DEFAULT_MAX_CHUNK_CHARS, Math.floor(maxContextSize / CHUNK_CONTEXT_RATIO)),
  )
}

function findSplitPoint(text: string, start: number, targetEnd: number, maxEnd: number): number {
  const boundedTarget = Math.min(targetEnd, text.length)
  const boundedMax = Math.min(maxEnd, text.length)
  const preferredSeparators = ["\n\n", "\r\n\r\n", "\n", "。", "；", "，", " "]

  for (const separator of preferredSeparators) {
    const index = text.lastIndexOf(separator, boundedTarget)
    if (index > start) {
      return index + separator.length
    }
  }

  for (const separator of preferredSeparators) {
    const index = text.indexOf(separator, boundedTarget)
    if (index > start && index < boundedMax) {
      return index + separator.length
    }
  }

  return boundedTarget
}

export function splitTextForDesensitization(text: string, maxChunkChars: number): string[] {
  if (!text) {
    return [text]
  }

  const safeMaxChunkChars = Math.max(MIN_CHUNK_CHARS, Math.floor(maxChunkChars))
  if (text.length <= safeMaxChunkChars) {
    return [text]
  }

  const chunks: string[] = []
  let cursor = 0

  while (cursor < text.length) {
    const targetEnd = Math.min(cursor + safeMaxChunkChars, text.length)
    if (targetEnd === text.length) {
      chunks.push(text.slice(cursor))
      break
    }

    const splitPoint = findSplitPoint(
      text,
      cursor,
      targetEnd,
      cursor + Math.floor(safeMaxChunkChars * 1.15),
    )
    chunks.push(text.slice(cursor, splitPoint))
    cursor = splitPoint
  }

  return chunks.filter((chunk) => chunk.length > 0)
}

function mergeFieldResults(
  resultSets: DocumentDesensitizationFieldResult[][],
): DocumentDesensitizationFieldResult[] {
  const merged = new Map<string, DocumentDesensitizationFieldResult>()

  for (const fields of resultSets) {
    for (const field of fields) {
      const title = field.title || "未命名字段"
      const existing = merged.get(title)
      if (!existing) {
        merged.set(title, { ...field, title })
        continue
      }

      const notes = [existing.notes, field.notes]
        .map((item) => item.trim())
        .filter(Boolean)

      merged.set(title, {
        title,
        count: existing.count + field.count,
        notes: [...new Set(notes)].join("；"),
      })
    }
  }

  return [...merged.values()]
}

export function mergeDocumentDesensitizationResults(
  results: DocumentDesensitizationResult[],
  summarySuffix?: string,
): DocumentDesensitizationResult {
  if (results.length === 0) {
    return {
      redactedMarkdown: "",
      replacementCount: 0,
      fields: [],
      summary: summarySuffix ?? "",
    }
  }

  const summaries = results
    .map((result) => result.summary.trim())
    .filter(Boolean)

  return {
    redactedMarkdown: results.map((result) => result.redactedMarkdown).join(""),
    replacementCount: results.reduce((sum, result) => sum + result.replacementCount, 0),
    fields: mergeFieldResults(results.map((result) => result.fields)),
    summary: [...new Set([...summaries, summarySuffix].filter(Boolean))].join("\n"),
  }
}
