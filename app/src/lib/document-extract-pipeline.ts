import {
  fileExists,
  getFileFingerprint,
  readFile,
  writeCaseFile,
  type FileFingerprint,
} from "@/commands/fs"
import type { OcrConfig } from "@/hooks/use-llm-config-for-ocr"
import {
  CANCELLED_MESSAGE,
  createAppError,
  isLegacyOfficeExtension,
  toAppError,
  unsupportedFormatError,
} from "@/lib/app-error"
import type { DocumentReadProgress } from "@/commands/documents"
import {
  buildDocumentOrganizationMessages,
  ensureOrganizableDocumentText,
  normalizeOrganizedDocumentMarkdown,
} from "@/lib/document-organizer"
import {
  getDocumentReadExtension,
  isNativeParseExtension,
  isOcrPathExtension,
} from "@/lib/document-read-strategy"
import { readCaseDocumentText } from "@/lib/document-text"
import {
  buildDocumentDraftMetadataPath,
  buildDocumentDraftPath,
} from "@/lib/ocr-draft"
import { readJsonFile, writeJsonFile } from "@/lib/json-file-store"
import { getFileName, relativePath } from "@/lib/path-utils"
import { streamChat, type ChatMessage } from "@/lib/llm-client"
import { getModelOutputTokenLimit } from "@/lib/llm-context-budget"
import {
  buildLongDocumentChunks,
  isRetryableLongDocumentError,
  runLongDocumentTask,
} from "@/lib/long-document"
import {
  isMarkdownTableDivider,
  parseMarkdownTableRow,
} from "@/lib/markdown-table-parser"
import { getProvider } from "@/lib/zhenguo-models"
import type { LlmConfig } from "@/stores/app-store"
import type { Case } from "@/types/case"

const DIRECT_TEXT_EXTENSIONS = new Set(["md", "markdown", "txt"])
const ORGANIZED_MARKDOWN_MIN_COVERAGE_RATIO = 0.6
const ORGANIZED_MARKDOWN_MIN_CHECK_CHARS = 200
const DOCUMENT_ORGANIZATION_CHUNK_CHARS = 12_000
const DOCUMENT_ORGANIZATION_MIN_BOUNDARY_CHARS = 6_000
const DOCUMENT_ORGANIZATION_MIN_CHUNK_CHARS = 4_000
const DOCUMENT_ORGANIZATION_OUTPUT_SAFETY_RATIO = 0.65
const DOCUMENT_ORGANIZATION_CONCURRENCY = 3
const DOCUMENT_ORGANIZATION_IDLE_TIMEOUT_MS = 5 * 60 * 1000
const ORGANIZED_DRAFT_SCHEMA_VERSION = 1
const ORGANIZED_DRAFT_EXTRACTOR_VERSION = "maotouying-organizer-2026-08-16-pdf-boundary-2"
const LEGACY_ORGANIZED_DRAFT_EXTRACTOR_VERSION = "maotouying-organizer-2026-08-02-long-document-1"

interface OrganizedDraftMetadata {
  schemaVersion: number
  extractorVersion: string
  sourceRelativePath: string
  sourceFingerprint: FileFingerprint
  usedSourceFallback?: boolean
  completionState?: "organized" | "source-fallback"
  failureStage?: "llm"
  fallbackReason?: string
  createdAt: string
}

export interface ExtractAndOrganizeOptions {
  currentCase: Case
  filePath: string
  llmConfig: LlmConfig
  ocrConfig?: OcrConfig
  signal: AbortSignal
  reuseExisting?: boolean
  organizationFailurePolicy?: "throw" | "save-source-fallback"
  onProgress?: (message: string, documentProgress?: DocumentReadProgress) => void
}

export interface ExtractAndOrganizeResult {
  organizedMarkdown: string
  organizedFilePath: string
  source: "cache-file" | "ocr-cache" | "fresh"
  usedSourceFallback?: boolean
  completionState?: "organized" | "source-fallback"
  failureStage?: "llm"
  fallbackReason?: string
}

interface OrganizedDocumentTextResult {
  markdown: string
}

interface OrganizedMarkdownCoverageFailure {
  rawSourceLength: number
  sourceLength: number
  organizedLength: number
  ratio: number
  sourceType: "html-table" | "markdown-table" | "text"
}

class DocumentCoverageRetryError extends Error {
  constructor(
    readonly failure: OrganizedMarkdownCoverageFailure,
    readonly chunkIndex: number,
    readonly totalChunks: number,
  ) {
    super(
      `第 ${chunkIndex + 1}/${totalChunks} 段模型整理结果未通过完整性检查：${formatCoverageFailure(failure)}。`,
    )
    this.name = "DocumentCoverageRetryError"
  }
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw createAppError("ABORTED", CANCELLED_MESSAGE)
  }
}

function fingerprintsEqual(left: FileFingerprint, right: FileFingerprint): boolean {
  return (
    left.sizeBytes === right.sizeBytes
    && left.modifiedNs === right.modifiedNs
    && left.sha256 === right.sha256
  )
}

function organizedDraftMatchesSource(
  metadata: OrganizedDraftMetadata | null,
  sourceRelativePath: string,
  sourceFingerprint: FileFingerprint,
): boolean {
  const extractorVersionMatches = metadata?.extractorVersion === ORGANIZED_DRAFT_EXTRACTOR_VERSION
    || (
      metadata?.extractorVersion === LEGACY_ORGANIZED_DRAFT_EXTRACTOR_VERSION
      && getDocumentReadExtension(sourceRelativePath) !== "pdf"
    )
  return Boolean(
    metadata
    && metadata.schemaVersion === ORGANIZED_DRAFT_SCHEMA_VERSION
    && extractorVersionMatches
    && metadata.sourceRelativePath === sourceRelativePath
    && metadata.sourceFingerprint
    && fingerprintsEqual(metadata.sourceFingerprint, sourceFingerprint),
  )
}

function canReuseOrganizedDraft(
  metadata: OrganizedDraftMetadata | null,
  sourceRelativePath: string,
  sourceFingerprint: FileFingerprint,
): boolean {
  return Boolean(
    organizedDraftMatchesSource(metadata, sourceRelativePath, sourceFingerprint)
    && !metadata?.usedSourceFallback
    && metadata?.completionState !== "source-fallback",
  )
}

function stripCoverageMarkup(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]*>/g, "")
}

function normalizeCoverageFragment(text: string): string {
  return text
    .replace(/&(?:nbsp|ensp|emsp|thinsp|zwnj|zwj);/gi, "")
    .replace(/&(?:amp|lt|gt|quot|apos|#39);/gi, "x")
    .replace(/&#(?:x[\da-f]+|\d+);/gi, "x")
    .replace(/\s+/g, "")
}

function getHtmlTableCoverage(text: string): {
  remainingText: string
  length: number
  found: boolean
} {
  let length = 0
  let found = false
  const remainingText = text.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, (table) => {
    found = true
    const rows = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
    if (rows.length === 0) {
      length += normalizeCoverageFragment(stripCoverageMarkup(table)).length
      return ""
    }
    for (const row of rows) {
      const rowHtml = row[1] ?? ""
      const cells = [...rowHtml.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
        .map((cell) => normalizeCoverageFragment(stripCoverageMarkup(cell[1] ?? "")))
        .filter(Boolean)
      if (cells.length === 0) {
        length += normalizeCoverageFragment(stripCoverageMarkup(rowHtml)).length
        continue
      }
      length += [...new Set(cells)].join("").length
    }
    return ""
  })
  return { remainingText, length, found }
}

function getCoverageTextLength(text: string): number {
  // GLM OCR commonly returns HTML tables, while Baidu document parsing may
  // return Markdown tables whose merged-cell text is repeated in every
  // expanded column. Count visible table content rather than markup, and only
  // count identical non-empty cells once per row so valid table cleanup does
  // not look like content loss. This normalization is for validation only;
  // the OCR source itself remains untouched.
  const htmlCoverage = getHtmlTableCoverage(text)
  return htmlCoverage.length + stripCoverageMarkup(htmlCoverage.remainingText)
    .split(/\r?\n/)
    .reduce((total, line) => {
      if (isMarkdownTableDivider(line)) {
        return total
      }

      const cells = parseMarkdownTableRow(line)
      if (!cells) {
        return total + normalizeCoverageFragment(line).length
      }

      const uniqueCells = new Set(
        cells
          .map(normalizeCoverageFragment)
          .filter(Boolean),
      )
      return total + [...uniqueCells].join("").length
    }, 0)
}

function getOrganizedMarkdownCoverageFailure(
  sourceText: string,
  organizedMarkdown: string,
): OrganizedMarkdownCoverageFailure | null {
  const rawSourceLength = normalizeCoverageFragment(stripCoverageMarkup(sourceText)).length
  const sourceLength = getCoverageTextLength(sourceText)
  if (sourceLength < ORGANIZED_MARKDOWN_MIN_CHECK_CHARS) {
    return null
  }

  const organizedLength = getCoverageTextLength(organizedMarkdown)
  const ratio = organizedLength / sourceLength
  if (ratio >= ORGANIZED_MARKDOWN_MIN_COVERAGE_RATIO) {
    return null
  }

  return {
    rawSourceLength,
    sourceLength,
    organizedLength,
    ratio,
    sourceType: /<table\b/i.test(sourceText)
      ? "html-table"
      : sourceText.split(/\r?\n/).some((line) => parseMarkdownTableRow(line) !== null)
        ? "markdown-table"
        : "text",
  }
}

function formatCoverageFailure(failure: OrganizedMarkdownCoverageFailure): string {
  const percentage = (failure.ratio * 100).toFixed(1).replace(/\.0$/, "")
  const sourceType = failure.sourceType === "html-table"
    ? "HTML 表格"
    : failure.sourceType === "markdown-table"
      ? "Markdown 表格"
      : "普通文本"
  return `表格感知覆盖率 ${percentage}%（整理结果 ${failure.organizedLength} 字 / 原文基准 ${failure.sourceLength} 字；原始可见文本 ${failure.rawSourceLength} 字；来源：${sourceType}）`
}

function appendCoverageRetryInstruction(
  messages: ChatMessage[],
  failure: OrganizedMarkdownCoverageFailure,
): ChatMessage[] {
  const percentage = (failure.ratio * 100).toFixed(1).replace(/\.0$/, "")
  return [
    ...messages,
    {
      role: "user",
      content: [
        "上一次整理未通过完整性检查，请重新整理同一段原文。",
        `上次输出仅覆盖 ${percentage}%（${failure.organizedLength} 字 / 基准 ${failure.sourceLength} 字）。`,
        "本次必须逐字完整保留全部问答、日期、金额、主体、表格和段落，禁止概括、合并、省略或用省略号代替原文。",
      ].join("\n"),
    },
  ]
}

function getOrganizerLabel(config: LlmConfig): string {
  return `${getProvider(config.selectedProvider).label} / ${config.selectedModel}`
}

function getOrganizationChunkOptions(
  config: Pick<LlmConfig, "selectedProvider" | "selectedModel">,
): { maxChunkChars: number; minBoundaryChars: number } {
  const outputLimit = getModelOutputTokenLimit(config)
  const maxChunkChars = Math.min(
    DOCUMENT_ORGANIZATION_CHUNK_CHARS,
    Math.max(
      DOCUMENT_ORGANIZATION_MIN_CHUNK_CHARS,
      Math.floor(outputLimit * DOCUMENT_ORGANIZATION_OUTPUT_SAFETY_RATIO),
    ),
  )
  return {
    maxChunkChars,
    minBoundaryChars: Math.min(
      DOCUMENT_ORGANIZATION_MIN_BOUNDARY_CHARS,
      Math.max(1, Math.floor(maxChunkChars / 2)),
    ),
  }
}

function redactExternalServiceDetail(detail: string): string {
  return detail
    .replace(/org-[a-z0-9]+/gi, "org-***")
    .replace(/<ak-[^>]+>/gi, "<ak-***>")
    .replace(/\b(?:ak|sk)-[a-z0-9_-]{8,}\b/gi, "***")
    .replace(/("(?:api[_-]?key|secret[_-]?key|access[_-]?token)"\s*:\s*")[^"]+("?)/gi, "$1***$2")
    .replace(/\bBearer\s+[a-z0-9._~-]+/gi, "Bearer ***")
    .trim()
}

function getLlmFallbackReason(error: unknown): string {
  const appError = toAppError(error)
  const detail = redactExternalServiceDetail(appError.detail)
  if (/完整性检查/i.test(detail)) {
    return detail.replace(/[。.]$/, "").slice(0, 240)
  }
  if (/明显短于/i.test(detail)) {
    return "模型整理结果未通过完整性检查"
  }
  if (/达到长度限制|max[_ ]output[_ ]tokens|finish.?reason.?length/i.test(detail)) {
    return "模型整理正文时达到长度限制，当前输出可能不完整"
  }
  if (/HTTP\s*429|rate.?limit|too many requests|请求过于频繁|限流/i.test(detail)) {
    if (/insufficient balance|exceeded_current_quota|quota|余额|额度|计费/i.test(detail)) {
      return "模型服务返回额度或计费状态异常（HTTP 429）"
    }
    return "模型服务请求过于频繁，退避重试后仍未恢复（HTTP 429）"
  }
  if (/timeout|timed out|请求超时|等待超过|超时/i.test(detail)) {
    return /连续|idle/i.test(detail)
      ? "模型流式响应连续 5 分钟未返回数据，自动重试后仍未恢复"
      : "模型整理请求超时，自动重试后仍未恢复"
  }
  if (/stream(?:ing)? response|response body|error decoding|body decode|流式响应|响应传输中断/i.test(detail)) {
    return "模型流式响应传输中断，自动重试后仍未恢复"
  }
  if (/无法连接|network|fetch|connection/i.test(detail)) {
    return "模型服务连接失败，自动重试后仍未恢复"
  }
  if (/HTTP\s+5\d\d|service unavailable|temporar/i.test(detail)) {
    return "模型服务暂时不可用，自动重试后仍未恢复"
  }
  if (appError.code === "MEMBERSHIP_REQUIRED") {
    return appError.detail
  }
  return detail.slice(0, 240) || "模型服务未返回可用结果"
}

function getModelSpecificOrganizationFailure(config: LlmConfig, error: unknown): string {
  const organizerLabel = getOrganizerLabel(config)
  const appError = toAppError(error)
  const detail = redactExternalServiceDetail(appError.detail)
  if (detail.startsWith(`${organizerLabel}：`)) {
    return detail
  }
  return `${organizerLabel}：${getLlmFallbackReason(error)}`
}

function buildSourceFallbackMarkdown(
  sourceText: string,
  fallbackReason: string,
): string {
  return [
    "> ⚠️ **未完成智能整理**",
    ">",
    `> OCR/解析已完成，但正文整理失败（${fallbackReason}）。`,
    "> 请从原文件再次点击“提取正文”重试；以下为本次完整 OCR/解析原文。",
    "",
    sourceText,
  ].join("\n")
}

export function buildDocumentOrganizationChunks(
  sourceText: string,
  config?: Pick<LlmConfig, "selectedProvider" | "selectedModel">,
): string[] {
  const chunkOptions = config
    ? getOrganizationChunkOptions(config)
    : {
        maxChunkChars: DOCUMENT_ORGANIZATION_CHUNK_CHARS,
        minBoundaryChars: DOCUMENT_ORGANIZATION_MIN_BOUNDARY_CHARS,
      }
  return buildLongDocumentChunks(sourceText, {
    maxChunkChars: chunkOptions.maxChunkChars,
    overlapChars: 0,
    minBoundaryChars: chunkOptions.minBoundaryChars,
    trim: true,
  }).map((chunk) => chunk.text.trim())
}

async function collectModelResponse(
  config: LlmConfig,
  messages: ChatMessage[],
  signal: AbortSignal,
): Promise<string> {
  let response = ""
  let streamError: Error | null = null
  let finishReason: "stop" | "tool_calls" | "length" | null = null

  await streamChat(
    config,
    messages,
    {
      onToken: (token) => {
        response += token
      },
      onDone: () => {},
      onError: (error) => {
        streamError = error
      },
      onFinishReason: (reason) => {
        finishReason = reason
      },
    },
    {
      signal,
      timeoutMs: null,
      idleTimeoutMs: DOCUMENT_ORGANIZATION_IDLE_TIMEOUT_MS,
      reasoningMode: "disabled",
    },
  )

  throwIfAborted(signal)

  if (streamError) {
    throw streamError
  }

  if (finishReason === "length") {
    throw createAppError(
      "INPUT_TOO_HEAVY",
      "模型整理正文时达到长度限制，当前输出可能不完整。",
      { hint: "请缩小上下文范围（拆分文件或选用更长上下文的模型）后重试。" },
    )
  }

  return response.trim()
}

async function organizeDocumentChunk(
  sourceText: string,
  fileLabel: string,
  chunkIndex: number,
  totalChunks: number,
  config: LlmConfig,
  signal: AbortSignal,
  attempt: number,
  previousCoverageFailure?: OrganizedMarkdownCoverageFailure,
  onProgress?: (message: string) => void,
): Promise<string> {
  const organizerLabel = getOrganizerLabel(config)
  onProgress?.(
    `正在整理当前第 ${chunkIndex + 1}/${totalChunks} 段 · 模型：${organizerLabel}...`,
  )
  const baseMessages = buildDocumentOrganizationMessages(fileLabel, sourceText, {
    index: chunkIndex + 1,
    total: totalChunks,
  })
  const organized = normalizeOrganizedDocumentMarkdown(
    await collectModelResponse(
      config,
      previousCoverageFailure
        ? appendCoverageRetryInstruction(baseMessages, previousCoverageFailure)
        : baseMessages,
      signal,
    ),
  )
  if (!organized) {
    throw createAppError(
      "UPSTREAM_FAILURE",
      `第 ${chunkIndex + 1}/${totalChunks} 段未返回可用的整理结果。`,
      { hint: "请重试一次；若多次失败，请检查当前模型的 API Key、余额和服务状态。" },
    )
  }

  const coverageFailure = getOrganizedMarkdownCoverageFailure(sourceText, organized)
  if (coverageFailure) {
    if (attempt < 2) {
      onProgress?.(
        `第 ${chunkIndex + 1}/${totalChunks} 段覆盖率不足，正在强化完整保留要求后重试 1 次...`,
      )
      throw new DocumentCoverageRetryError(coverageFailure, chunkIndex, totalChunks)
    }
    throw createAppError(
      "UPSTREAM_FAILURE",
      `第 ${chunkIndex + 1}/${totalChunks} 段模型整理结果未通过完整性检查（已重试 1 次）：${formatCoverageFailure(coverageFailure)}。`,
      { hint: "请重试一次；若结果仍明显偏短，请核对完整 OCR 原文。" },
    )
  }

  return organized
}

async function organizeDocumentText(
  sourceText: string,
  fileLabel: string,
  config: LlmConfig,
  signal: AbortSignal,
  onProgress?: (message: string) => void,
): Promise<OrganizedDocumentTextResult> {
  let completedChunks = 0
  const organizerLabel = getOrganizerLabel(config)
  const chunkOptions = getOrganizationChunkOptions(config)
  const coverageFailures = new Map<number, OrganizedMarkdownCoverageFailure>()
  try {
    const markdown = await runLongDocumentTask({
      text: sourceText,
      mode: "ordered-transform",
      chunkOptions: {
        maxChunkChars: chunkOptions.maxChunkChars,
        minBoundaryChars: chunkOptions.minBoundaryChars,
        trim: true,
      },
      concurrency: DOCUMENT_ORGANIZATION_CONCURRENCY,
      signal,
      onChunksReady: (chunks) => onProgress?.(
        `正文提取完成，准备整理 ${chunks.length} 段（最多 ${DOCUMENT_ORGANIZATION_CONCURRENCY} 段并行） · 模型：${organizerLabel}...`,
      ),
      processChunk: async (chunk, context) => {
        throwIfAborted(context.signal)
        let organized: string
        try {
          organized = await organizeDocumentChunk(
            chunk.text,
            fileLabel,
            chunk.index,
            context.totalChunks,
            config,
            context.signal,
            context.attempt,
            coverageFailures.get(chunk.index),
            onProgress,
          )
        } catch (error) {
          if (error instanceof DocumentCoverageRetryError) {
            coverageFailures.set(chunk.index, error.failure)
          }
          throw error
        }
        coverageFailures.delete(chunk.index)
        completedChunks += 1
        onProgress?.(`正在整理 ${completedChunks}/${context.totalChunks} 段...`)
        return organized
      },
      merge: (results) => normalizeOrganizedDocumentMarkdown(results.join("\n\n")),
      shouldRetry: (error) => (
        error instanceof DocumentCoverageRetryError
        || isRetryableLongDocumentError(error)
      ),
      getRetryDelayMs: (error) => error instanceof DocumentCoverageRetryError ? 0 : 2_000,
    })

    return {
      markdown,
    }
  } catch (error) {
    throwIfAborted(signal)
    const appError = toAppError(error)
    if (/完整性检查|明显短于|达到长度限制|max[_ ]output[_ ]tokens|finish.?reason.?length/i.test(appError.detail)) {
      onProgress?.("模型整理结果不完整，正在保留完整提取正文...")
    }
    throw createAppError(
      appError.code,
      getModelSpecificOrganizationFailure(config, error),
      {
        hint: appError.hint,
        cause: error,
      },
    )
  }
}

export async function extractAndOrganizeDocument({
  currentCase,
  filePath,
  llmConfig,
  ocrConfig,
  signal,
  reuseExisting = true,
  organizationFailurePolicy = "throw",
  onProgress,
}: ExtractAndOrganizeOptions): Promise<ExtractAndOrganizeResult> {
  const extension = getDocumentReadExtension(filePath)

  // 在调用后端前就拦截不支持的格式，避免落到一坨「原生解析未提取到可读文本」式的错误里。
  if (isLegacyOfficeExtension(extension)) {
    throw unsupportedFormatError(extension)
  }
  if (
    !DIRECT_TEXT_EXTENSIONS.has(extension) &&
    !isNativeParseExtension(extension) &&
    !isOcrPathExtension(extension)
  ) {
    throw unsupportedFormatError(extension)
  }

  if (DIRECT_TEXT_EXTENSIONS.has(extension)) {
    onProgress?.("源文件已是 Markdown/TXT，跳过正文整理...")
    const directMarkdown = await readFile(filePath)
    throwIfAborted(signal)
    if (!directMarkdown.trim()) {
      throw createAppError("FILE_IO", "源文件正文为空，无法执行文档脱敏。", {
        hint: "请确认文件确实包含可读内容，或换一个文件再试。",
      })
    }

    return {
      organizedMarkdown: directMarkdown,
      organizedFilePath: filePath,
      source: "fresh",
    }
  }

  const organizedFilePath = buildDocumentDraftPath(currentCase.path, filePath)
  const organizedMetadataPath = buildDocumentDraftMetadataPath(currentCase.path, filePath)
  const sourceRelativePath = relativePath(currentCase.path, filePath) ?? getFileName(filePath)
  const sourceFingerprint = await getFileFingerprint(filePath)
  if (reuseExisting && await fileExists(organizedFilePath)) {
    const metadata = await readJsonFile<OrganizedDraftMetadata | null>(
      organizedMetadataPath,
      null,
    ).catch(() => null)
    if (canReuseOrganizedDraft(metadata, sourceRelativePath, sourceFingerprint)) {
      onProgress?.("已命中并验证整理后文档，跳过整理...")
      const organizedMarkdown = await readFile(organizedFilePath)
      throwIfAborted(signal)
      if (!organizedMarkdown.trim()) {
        throw createAppError("FILE_IO", "整理后文档内容为空。", {
          hint: "请删除已有的整理稿后重试，或换一个文件再试。",
        })
      }

      return {
        organizedMarkdown,
        organizedFilePath,
        source: "cache-file",
        completionState: "organized",
      }
    }
    onProgress?.(
      organizedDraftMatchesSource(metadata, sourceRelativePath, sourceFingerprint)
        && (metadata?.usedSourceFallback || metadata?.completionState === "source-fallback")
        ? "已有未完成智能整理草稿，正在重新尝试整理..."
        : "已有整理稿与当前源文件不匹配，正在重新整理...",
    )
  }

  onProgress?.("正在提取正文（OCR/解析）...")
  const draftResult = await readCaseDocumentText({
    casePath: currentCase.path,
    absoluteFilePath: filePath,
    ocrConfig,
    owner: "document-desensitization",
    bumpDataVersion: true,
    signal,
    onCacheMiss: () => onProgress?.("未命中正文缓存，正在提取正文..."),
    onProgress: (progress) => onProgress?.(progress.message, progress),
  })
  throwIfAborted(signal)

  const sourceText = ensureOrganizableDocumentText(draftResult.text)
  const fileLabel = relativePath(currentCase.path, filePath) ?? getFileName(filePath)
  const organizerLabel = getOrganizerLabel(llmConfig)
  if (draftResult.source === "cache") {
    onProgress?.("已命中正文缓存，准备整理 Markdown 结构...")
  }
  let organizedMarkdown = ""
  let usedSourceFallback = false
  let fallbackReason: string | undefined
  try {
    const organizationResult = await organizeDocumentText(
      sourceText,
      fileLabel,
      llmConfig,
      signal,
      onProgress,
    )
    organizedMarkdown = organizationResult.markdown
    throwIfAborted(signal)

    if (!organizedMarkdown) {
      throw createAppError("UPSTREAM_FAILURE", "LLM 未返回可用的整理结果。", {
        hint: "请重试一次；若多次失败，请检查 LLM 设置或更换模型。",
      })
    }

    const coverageFailure = getOrganizedMarkdownCoverageFailure(sourceText, organizedMarkdown)
    if (coverageFailure) {
      fallbackReason = `${organizerLabel}：模型整理结果未通过完整性检查：${formatCoverageFailure(coverageFailure)}`
      onProgress?.("模型整理结果不完整，正在保留完整提取正文...")
    }
  } catch (error) {
    throwIfAborted(signal)
    if (organizationFailurePolicy === "throw") throw error
    fallbackReason = getModelSpecificOrganizationFailure(llmConfig, error)
    onProgress?.(
      `OCR/解析已完成，但 ${organizerLabel} 整理失败，正在保存完整原文...`,
    )
  }

  if (fallbackReason) {
    organizedMarkdown = organizationFailurePolicy === "save-source-fallback"
      ? buildSourceFallbackMarkdown(sourceText, fallbackReason)
      : sourceText
    usedSourceFallback = true
  }

  onProgress?.(
    usedSourceFallback
      ? "正在保存完整提取正文..."
      : "正在保存整理后正文...",
  )
  throwIfAborted(signal)
  const currentFingerprint = await getFileFingerprint(filePath)
  if (!fingerprintsEqual(sourceFingerprint, currentFingerprint)) {
    throw createAppError(
      "FILE_IO",
      "源文件在整理期间发生变化，已停止保存整理稿。",
      { hint: "请等待外部编辑或同步完成后重新执行。" },
    )
  }
  const overwrite = await fileExists(organizedFilePath)
  await writeCaseFile(
    currentCase.path,
    organizedFilePath,
    organizedMarkdown,
    overwrite,
  )
  await writeJsonFile(organizedMetadataPath, {
    schemaVersion: ORGANIZED_DRAFT_SCHEMA_VERSION,
    extractorVersion: ORGANIZED_DRAFT_EXTRACTOR_VERSION,
    sourceRelativePath,
    sourceFingerprint: currentFingerprint,
    completionState: usedSourceFallback ? "source-fallback" : "organized",
    ...(usedSourceFallback ? {
      usedSourceFallback: true,
      failureStage: "llm" as const,
      fallbackReason,
    } : {}),
    createdAt: new Date().toISOString(),
  } satisfies OrganizedDraftMetadata)
  throwIfAborted(signal)

  return {
    organizedMarkdown,
    organizedFilePath,
    source: draftResult.source === "cache" ? "ocr-cache" : "fresh",
    completionState: usedSourceFallback ? "source-fallback" : "organized",
    ...(usedSourceFallback ? {
      usedSourceFallback: true,
      failureStage: "llm" as const,
      fallbackReason,
    } : {}),
  }
}
