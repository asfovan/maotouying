import { marked } from "marked"
import type {
  LongDocumentChunk,
  LongDocumentChunkOptions,
} from "@/lib/long-document/types"

export const DEFAULT_LONG_DOCUMENT_CHUNK_CHARS = 12_000
export const DEFAULT_LONG_DOCUMENT_OVERLAP_CHARS = 800

const PREFERRED_BOUNDARIES = [
  "\n\n",
  "\n",
  "。",
  "；",
  "！",
  "？",
  ". ",
  "; ",
  " ",
]

function safeBoundary(text: string, position: number): number {
  const bounded = Math.max(0, Math.min(text.length, position))
  if (
    bounded > 0
    && bounded < text.length
    && /[\uD800-\uDBFF]/.test(text[bounded - 1] ?? "")
    && /[\uDC00-\uDFFF]/.test(text[bounded] ?? "")
  ) {
    return bounded - 1
  }
  return bounded
}

function collectMarkdownBoundaries(text: string): number[] {
  try {
    const tokens = marked.lexer(text) as Array<{ raw?: string }>
    const boundaries: number[] = []
    let offset = 0
    for (const token of tokens) {
      if (typeof token.raw !== "string" || token.raw.length === 0) {
        continue
      }
      offset += token.raw.length
      if (offset <= text.length) {
        boundaries.push(offset)
      }
    }
    return offset === text.length ? boundaries : []
  } catch {
    return []
  }
}

function findPreferredBoundary(
  text: string,
  start: number,
  hardEnd: number,
  minEnd: number,
): number {
  for (const separator of PREFERRED_BOUNDARIES) {
    const index = text.lastIndexOf(separator, hardEnd - 1)
    if (index >= minEnd && index >= start) {
      return safeBoundary(text, index + separator.length)
    }
  }
  return safeBoundary(text, hardEnd)
}

function findChunkEnd(
  text: string,
  start: number,
  hardEnd: number,
  minBoundaryChars: number,
  markdownBoundaries: readonly number[],
): number {
  if (hardEnd >= text.length) {
    return text.length
  }

  const minEnd = Math.min(hardEnd, start + minBoundaryChars)
  for (let index = markdownBoundaries.length - 1; index >= 0; index -= 1) {
    const boundary = markdownBoundaries[index]
    if (boundary > hardEnd) continue
    if (boundary >= minEnd) return safeBoundary(text, boundary)
    break
  }

  return findPreferredBoundary(text, start, hardEnd, minEnd)
}

export function assertLongDocumentCoverage(
  chunks: readonly LongDocumentChunk[],
  sourceLength: number,
): void {
  if (sourceLength === 0) {
    if (chunks.length !== 0) {
      throw new Error("空文档不应生成长文分块")
    }
    return
  }
  if (chunks.length === 0 || chunks[0]?.start !== 0) {
    throw new Error("长文分块未从文档起点开始")
  }

  let coveredEnd = 0
  for (const [index, chunk] of chunks.entries()) {
    if (
      chunk.index !== index
      || chunk.start < 0
      || chunk.end <= chunk.start
      || chunk.end > sourceLength
      || chunk.start > coveredEnd
      || chunk.text.length !== chunk.end - chunk.start
    ) {
      throw new Error(`长文第 ${index + 1} 个分块范围无效`)
    }
    coveredEnd = Math.max(coveredEnd, chunk.end)
  }

  if (coveredEnd !== sourceLength) {
    throw new Error("长文分块未覆盖文档末尾")
  }
}

export function buildLongDocumentChunks(
  source: string,
  options: LongDocumentChunkOptions = {},
): LongDocumentChunk[] {
  const text = options.trim === true ? source.trim() : source
  if (!text.trim()) return []

  const maxChunkChars = Math.max(
    1,
    Math.floor(options.maxChunkChars ?? DEFAULT_LONG_DOCUMENT_CHUNK_CHARS),
  )
  const overlapChars = Math.max(
    0,
    Math.min(
      maxChunkChars - 1,
      Math.floor(options.overlapChars ?? 0),
    ),
  )
  const minBoundaryChars = Math.max(
    1,
    Math.min(
      maxChunkChars,
      Math.floor(options.minBoundaryChars ?? maxChunkChars * 0.5),
    ),
  )
  const markdownBoundaries = options.semanticMarkdown === false
    ? []
    : collectMarkdownBoundaries(text)
  const chunks: LongDocumentChunk[] = []
  let start = 0

  while (start < text.length) {
    const hardEnd = Math.min(text.length, start + maxChunkChars)
    const end = findChunkEnd(
      text,
      start,
      hardEnd,
      minBoundaryChars,
      markdownBoundaries,
    )
    if (end <= start) {
      throw new Error("长文分块无法向前推进")
    }

    chunks.push({
      index: chunks.length,
      start,
      end,
      text: text.slice(start, end),
    })
    if (end >= text.length) break

    const nextStart = safeBoundary(text, Math.max(start + 1, end - overlapChars))
    start = nextStart > start ? nextStart : end
  }

  assertLongDocumentCoverage(chunks, text.length)
  return chunks
}

export function mergeOrderedLongDocumentText(results: readonly string[]): string {
  return results.join("")
}
