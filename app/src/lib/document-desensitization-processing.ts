import { createAppError } from "@/lib/app-error"
import type {
  DocumentDesensitizationFieldResult,
  DocumentDesensitizationResult,
} from "@/lib/document-desensitization-prompts"
import { estimateTextTokens } from "@/lib/llm-context-budget"
import { buildLongDocumentChunks } from "@/lib/long-document"

export const DOCUMENT_DESENSITIZATION_LENGTH_LIMIT_MESSAGE =
  "模型输出达到长度限制，当前分块可能不完整。已停止保存，请缩小分块后重试。"

const DEFAULT_MAX_CHUNK_CHARS = 12000
const MIN_CHUNK_CHARS = 3000
const TARGET_CONTEXT_RATIO = 0.6

export function createLlmLengthLimitError(): Error {
  return createAppError("INPUT_TOO_HEAVY", DOCUMENT_DESENSITIZATION_LENGTH_LIMIT_MESSAGE, {
    hint: "请缩小一次处理的分块（拆分文件），或换用上下文更长的模型重试。",
  })
}

export function isLlmLengthLimitError(error: unknown): boolean {
  return (
    error instanceof Error
    && error.message.includes(DOCUMENT_DESENSITIZATION_LENGTH_LIMIT_MESSAGE)
  )
}

export function getDocumentDesensitizationChunkSize(
  maxInputContextTokens: number,
  text = "",
): number {
  if (!Number.isFinite(maxInputContextTokens) || maxInputContextTokens <= 0) {
    return DEFAULT_MAX_CHUNK_CHARS
  }

  const targetTokens = Math.max(2000, Math.floor(maxInputContextTokens * TARGET_CONTEXT_RATIO))
  if (!text) {
    return Math.max(MIN_CHUNK_CHARS, Math.floor(targetTokens / 0.8))
  }

  const totalTokens = estimateTextTokens(text)
  if (totalTokens <= targetTokens) {
    return Math.max(MIN_CHUNK_CHARS, text.length)
  }

  const ratio = totalTokens / Math.max(text.length, 1)
  return Math.max(MIN_CHUNK_CHARS, Math.floor(targetTokens / Math.max(ratio, 0.1)))
}

export function splitTextForDesensitization(text: string, maxChunkChars: number): string[] {
  if (!text) {
    return [text]
  }

  const safeMaxChunkChars = Math.max(MIN_CHUNK_CHARS, Math.floor(maxChunkChars))
  return buildLongDocumentChunks(text, {
    maxChunkChars: safeMaxChunkChars,
    overlapChars: 0,
    trim: false,
  }).map((chunk) => chunk.text)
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
