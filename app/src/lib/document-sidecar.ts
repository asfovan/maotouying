import { streamChat, type ChatMessage } from "@/lib/llm-client"
import { validateChatLlmConfig } from "@/lib/llm-config"
import { sanitizeFilename } from "@/lib/file-name"
import { getFileName, getFileStem, joinPath, normalizePath } from "@/lib/path-utils"
import type { LlmConfig } from "@/stores/app-store"

const DOCUMENT_REWRITE_TIMEOUT_MS = 150_000
const DOCUMENT_REWRITE_MAX_CHUNK_CHARS = 14_000
const DOCUMENT_REWRITE_MIN_CHUNK_CHARS = 8_000
const DOCUMENT_REWRITE_FALLBACK_MIN_CHUNK_CHARS = 3_000
const DOCUMENT_REWRITE_MAX_DIRECT_RETRIES = 1
const DOCUMENT_REWRITE_MAX_SPLIT_DEPTH = 2

const DOCUMENT_MARKDOWN_SYSTEM_PROMPT = [
  "你是法律文档整理助手。",
  "任务：把提取出的原始文本整理成清晰、可读、可落库的 Markdown。",
  "要求：",
  "1. 输出必须是纯 Markdown，不要输出解释、前言、后记、代码围栏。",
  "2. 如果原文是 HTML，需转换为 Markdown，去掉无意义的样式、class、span 等标签。",
  "3. 保留原有标题层级、段落、列表、表格、引用和编号结构。",
  "4. 不要虚构内容；缺失、模糊或无法判断的地方保持原样。",
  "5. 如果正文中存在明显的页眉、页脚、重复导航或广告性碎片，按常识清理。",
  "6. 法律文书中的时间、金额、当事人、条款编号等关键信息要尽量原样保留。",
].join("\n")

export const DOCUMENT_MARKDOWN_DISCLAIMER = [
  "> 本文件由 AI 基于原始文档提取结果自动整理生成，可能存在识别误差、格式偏差或内容不准确之处，仅供辅助参考，请务必人工复核。",
].join("\n")

export const DOCUMENT_MARKDOWN_RAW_HEADER =
  '> 提取原文（待整理）：以下内容为文档原始提取结果，尚未经过 AI 整理，格式可能较乱。如需整理，请点击\u201c重新提取文本\u201d。'

export const DOCUMENT_RAW_SIDECAR_PREFIX = "整理 - "
export const DOCUMENT_DRAFT_PREFIX = "草稿 - "

export function buildRawExtractionSidecar(markdown: string): string {
  const trimmed = markdown.trim()
  if (!trimmed) return DOCUMENT_MARKDOWN_RAW_HEADER
  return `${DOCUMENT_MARKDOWN_RAW_HEADER}\n\n${trimmed}`
}

export function buildDocumentSidecarPath(filePath: string): string {
  const normalized = normalizePath(filePath)
  const fileName = getFileName(normalized)
  const lastSlashIndex = normalized.lastIndexOf("/")
  const directory = lastSlashIndex >= 0 ? normalized.slice(0, lastSlashIndex) : ""
  const sidecarName = `${DOCUMENT_RAW_SIDECAR_PREFIX}${fileName}.md`
  return directory ? `${directory}/${sidecarName}` : sidecarName
}

function getDocumentSourceFileName(filePath: string): string {
  const fileName = getFileName(normalizePath(filePath))

  if (
    fileName.startsWith(DOCUMENT_RAW_SIDECAR_PREFIX) &&
    fileName.toLowerCase().endsWith(".md")
  ) {
    return fileName.slice(DOCUMENT_RAW_SIDECAR_PREFIX.length, -3)
  }

  return fileName
}

function getDocumentDraftBaseName(filePath: string): string {
  const sourceFileName = getDocumentSourceFileName(filePath)
  return sanitizeFilename(getFileStem(sourceFileName)) || "未命名文件"
}

export function buildDocumentDraftPath(
  casePath: string,
  filePath: string,
  duplicateIndex = 0,
): string {
  const draftBaseName = getDocumentDraftBaseName(filePath)
  const numberedName =
    duplicateIndex > 0
      ? `${DOCUMENT_DRAFT_PREFIX}${draftBaseName} (${duplicateIndex + 1}).md`
      : `${DOCUMENT_DRAFT_PREFIX}${draftBaseName}.md`

  return joinPath(casePath, "drafts", numberedName)
}

export function normalizeDocumentMarkdownResponse(content: string): string {
  const trimmed = content.trim()
  const fenced = trimmed.match(/^```(?:markdown|md|html|text)?\s*\n([\s\S]*?)\n```$/i)
  const unwrapped = fenced?.[1] ?? trimmed
  return unwrapped.trim()
}

export function prependDocumentDisclaimer(markdown: string): string {
  const trimmed = markdown.trim()
  if (!trimmed) {
    return DOCUMENT_MARKDOWN_DISCLAIMER
  }

  if (trimmed.startsWith(DOCUMENT_MARKDOWN_DISCLAIMER)) {
    return trimmed
  }

  return `${DOCUMENT_MARKDOWN_DISCLAIMER}\n\n${trimmed}`
}

export function prepareExtractedContentForRewrite(content: string): string {
  let normalized = content.replace(/\r\n?/g, "\n").trim()

  const looksLikeHtml = /<\/?[a-z][^>]*>/i.test(normalized)
  if (looksLikeHtml) {
    normalized = normalized
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "")
      .replace(/<([a-zA-Z][\w:-]*)(?:\s+[^<>]*?)?(\/?)>/g, "<$1$2>")
      .replace(/>\s+</g, "><")
  }

  normalized = normalized
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim()

  return normalized
}

export function splitDocumentForRewrite(content: string, maxChunkChars: number): string[] {
  const normalized = content.trim()
  if (!normalized) {
    return []
  }

  const chunks: string[] = []
  const paragraphs = normalized.split(/\n{2,}/)
  let current = ""

  const pushChunk = (value: string) => {
    const trimmed = value.trim()
    if (trimmed) {
      chunks.push(trimmed)
    }
  }

  const splitOversizedParagraph = (paragraph: string) => {
    const lines = paragraph.split("\n")
    let buffer = ""

    for (const line of lines) {
      const next = buffer ? `${buffer}\n${line}` : line
      if (next.length <= maxChunkChars) {
        buffer = next
        continue
      }

      if (buffer) {
        pushChunk(buffer)
      }

      if (line.length <= maxChunkChars) {
        buffer = line
        continue
      }

      let start = 0
      while (start < line.length) {
        pushChunk(line.slice(start, start + maxChunkChars))
        start += maxChunkChars
      }
      buffer = ""
    }

    if (buffer) {
      pushChunk(buffer)
    }
  }

  for (const paragraph of paragraphs) {
    const trimmedParagraph = paragraph.trim()
    if (!trimmedParagraph) {
      continue
    }

    const candidate = current ? `${current}\n\n${trimmedParagraph}` : trimmedParagraph
    if (candidate.length <= maxChunkChars) {
      current = candidate
      continue
    }

    if (current) {
      pushChunk(current)
      current = ""
    }

    if (trimmedParagraph.length <= maxChunkChars) {
      current = trimmedParagraph
      continue
    }

    splitOversizedParagraph(trimmedParagraph)
  }

  if (current) {
    pushChunk(current)
  }

  return chunks
}

function getDocumentRewriteConfig(config: LlmConfig): LlmConfig {
  return {
    ...config,
    maxContextSize: Math.min(config.maxContextSize, 65_536),
    zhenguoReasoningEffort: "low",
  }
}

function getRewriteChunkChars(config: LlmConfig): number {
  return Math.min(
    Math.max(Math.floor(config.maxContextSize / 6), DOCUMENT_REWRITE_MIN_CHUNK_CHARS),
    DOCUMENT_REWRITE_MAX_CHUNK_CHARS,
  )
}

function getDocumentRewriteProgressLabel(chunkIndex: number, totalChunks: number): string {
  return `${chunkIndex + 1}/${totalChunks}`
}

function getDocumentRewriteSubProgressLabel(
  parentLabel: string,
  subIndex: number,
  totalSubChunks: number,
): string {
  return `${parentLabel}，拆分 ${subIndex + 1}/${totalSubChunks}`
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isRetryableDocumentRewriteError(error: unknown): boolean {
  const message = getErrorMessage(error).toLowerCase()

  return [
    "failed to read streaming response",
    "connection lost during streaming",
    "request timed out or network error",
    "load failed",
    "timed out",
    "timeout",
    "deadline has elapsed",
    "connection reset",
    "broken pipe",
    "unexpected eof",
    "stream error",
    "stream closed",
    "http 502",
    "http 503",
    "http 504",
    "upstream_error",
  ].some((candidate) => message.includes(candidate))
}

function normalizeDocumentRewriteError(error: unknown, chunkIndex: number): Error {
  if (error instanceof Error && !isRetryableDocumentRewriteError(error)) {
    return error
  }

  const message = getErrorMessage(error)
  if (isRetryableDocumentRewriteError(error)) {
    return new Error(`整理第 ${chunkIndex + 1} 段内容时流式响应中断：${message}`)
  }

  return new Error(message)
}

function getFallbackChunkChars(maxChunkChars: number): number {
  return Math.max(DOCUMENT_REWRITE_FALLBACK_MIN_CHUNK_CHARS, Math.floor(maxChunkChars / 2))
}

async function rewriteChunkToMarkdown(params: {
  config: LlmConfig
  filePath: string
  chunk: string
  chunkIndex: number
  totalChunks: number
  promptLabel?: string
  signal?: AbortSignal
}): Promise<string> {
  const messages: ChatMessage[] = [
    {
      role: "system",
      content: DOCUMENT_MARKDOWN_SYSTEM_PROMPT,
    },
    {
      role: "user",
      content: [
        `源文件：${normalizePath(params.filePath)}`,
        `当前整理分段：${params.promptLabel ?? getDocumentRewriteProgressLabel(params.chunkIndex, params.totalChunks)}`,
        "请只整理当前这一段原始内容，不要补写不存在的前后文，不要添加额外说明。",
        "请直接输出该段整理后的 Markdown。",
        params.chunk,
      ].join("\n\n"),
    },
  ]

  let result = ""
  let streamError: Error | null = null
  let timedOut = false
  const controller = new AbortController()
  const timeoutId = globalThis.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, DOCUMENT_REWRITE_TIMEOUT_MS)

  const abortHandler = () => controller.abort()
  params.signal?.addEventListener("abort", abortHandler, { once: true })

  try {
    await streamChat(
      params.config,
      messages,
      {
        onToken: (token) => {
          result += token
        },
        onDone: () => {},
        onError: (error) => {
          streamError = error
        },
      },
      {
        signal: controller.signal,
        toolChoice: "none",
        // 文档整理已有分段级超时控制，这里禁用通用总超时，避免大文件在收尾阶段被额外截断。
        timeoutMs: null,
      },
    )
  } finally {
    globalThis.clearTimeout(timeoutId)
    params.signal?.removeEventListener("abort", abortHandler)
  }

  if (timedOut) {
    throw new Error(`整理第 ${params.chunkIndex + 1} 段内容超时（${Math.floor(DOCUMENT_REWRITE_TIMEOUT_MS / 1000)} 秒）`)
  }

  if (streamError) {
    throw streamError
  }

  const markdown = normalizeDocumentMarkdownResponse(result)
  if (!markdown) {
    throw new Error(`LLM 未返回第 ${params.chunkIndex + 1} 段的可用 Markdown。`)
  }

  return markdown
}

async function rewriteChunkToMarkdownWithRecovery(params: {
  config: LlmConfig
  filePath: string
  chunk: string
  chunkIndex: number
  totalChunks: number
  maxChunkChars: number
  signal?: AbortSignal
  splitDepth?: number
  progressLabel?: string
  onProgress?: (message: string, ratio: number) => void
}): Promise<string> {
  const progressLabel = params.progressLabel ?? getDocumentRewriteProgressLabel(params.chunkIndex, params.totalChunks)
  const splitDepth = params.splitDepth ?? 0
  let lastError: unknown

  for (let attempt = 0; attempt <= DOCUMENT_REWRITE_MAX_DIRECT_RETRIES; attempt += 1) {
    params.onProgress?.(
      attempt === 0
        ? `正在整理（第 ${progressLabel} 段）...`
        : `正在整理（第 ${progressLabel} 段，正在重试 ${attempt}/${DOCUMENT_REWRITE_MAX_DIRECT_RETRIES}）...`,
      0,
    )

    try {
      return await rewriteChunkToMarkdown({
        config: params.config,
        filePath: params.filePath,
        chunk: params.chunk,
        chunkIndex: params.chunkIndex,
        totalChunks: params.totalChunks,
        promptLabel: progressLabel,
        signal: params.signal,
      })
    } catch (error) {
      if (params.signal?.aborted) {
        throw error
      }
      lastError = error
      if (!isRetryableDocumentRewriteError(error) || attempt >= DOCUMENT_REWRITE_MAX_DIRECT_RETRIES) {
        break
      }
    }
  }

  if (!isRetryableDocumentRewriteError(lastError) || splitDepth >= DOCUMENT_REWRITE_MAX_SPLIT_DEPTH) {
    throw normalizeDocumentRewriteError(lastError, params.chunkIndex)
  }

  const fallbackChunkChars = getFallbackChunkChars(params.maxChunkChars)
  if (fallbackChunkChars >= params.maxChunkChars || params.chunk.length <= fallbackChunkChars) {
    throw normalizeDocumentRewriteError(lastError, params.chunkIndex)
  }

  const subChunks = splitDocumentForRewrite(params.chunk, fallbackChunkChars)
  if (subChunks.length <= 1) {
    throw normalizeDocumentRewriteError(lastError, params.chunkIndex)
  }

  const parts: string[] = []

  for (const [subIndex, subChunk] of subChunks.entries()) {
    const subProgressLabel = getDocumentRewriteSubProgressLabel(progressLabel, subIndex, subChunks.length)
    params.onProgress?.(
      `正在整理（第 ${progressLabel} 段，已拆分为 ${subChunks.length} 段，当前 ${subIndex + 1}/${subChunks.length}）...`,
      subIndex / subChunks.length,
    )

    const markdown = await rewriteChunkToMarkdownWithRecovery({
      config: params.config,
      filePath: params.filePath,
      chunk: subChunk,
      chunkIndex: params.chunkIndex,
      totalChunks: params.totalChunks,
      maxChunkChars: fallbackChunkChars,
      signal: params.signal,
      splitDepth: splitDepth + 1,
      progressLabel: subProgressLabel,
      onProgress: (message, ratio) => {
        params.onProgress?.(message, (subIndex + ratio) / subChunks.length)
      },
    })
    parts.push(markdown)
  }

  return parts.join("\n\n")
}

export async function rewriteExtractedDocumentToMarkdown(params: {
  config: LlmConfig
  filePath: string
  extractedContent: string
  signal?: AbortSignal
  onProgress?: (message: string, ratio: number) => void
}): Promise<string> {
  const validationError = validateChatLlmConfig(params.config)
  if (validationError) {
    throw new Error(validationError)
  }

  const rewriteConfig = getDocumentRewriteConfig(params.config)
  const preparedContent = prepareExtractedContentForRewrite(params.extractedContent)
  const rewriteChunkChars = getRewriteChunkChars(rewriteConfig)
  const chunks = splitDocumentForRewrite(preparedContent, rewriteChunkChars)

  if (chunks.length === 0) {
    throw new Error("提取结果为空，无法整理。")
  }

  const parts: string[] = []
  for (const [index, chunk] of chunks.entries()) {
    const markdown = await rewriteChunkToMarkdownWithRecovery({
      config: rewriteConfig,
      filePath: params.filePath,
      chunk,
      chunkIndex: index,
      totalChunks: chunks.length,
      maxChunkChars: rewriteChunkChars,
      signal: params.signal,
      progressLabel: chunks.length > 1 ? getDocumentRewriteProgressLabel(index, chunks.length) : "1/1",
      onProgress: (message, ratio) => {
        params.onProgress?.(message, (index + ratio) / chunks.length)
      },
    })
    parts.push(markdown)
  }

  params.onProgress?.("正在整理，正在追加免责申明并写入文件...", 0.95)

  return prependDocumentDisclaimer(parts.join("\n\n").trim())
}
