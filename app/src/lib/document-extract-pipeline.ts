import {
  fileExists,
  getFileFingerprint,
  readFile,
  writeCaseFile,
  type FileFingerprint,
} from "@/commands/fs"
import PQueue from "p-queue"
import type { OcrConfig } from "@/hooks/use-llm-config-for-ocr"
import {
  createAppError,
  isLegacyOfficeExtension,
  unsupportedFormatError,
} from "@/lib/app-error"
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
import type { LlmConfig } from "@/stores/app-store"
import type { Case } from "@/types/case"

const DIRECT_TEXT_EXTENSIONS = new Set(["md", "markdown", "txt"])
const ORGANIZED_MARKDOWN_MIN_COVERAGE_RATIO = 0.6
const ORGANIZED_MARKDOWN_MIN_CHECK_CHARS = 200
const DOCUMENT_ORGANIZATION_CHUNK_CHARS = 12_000
const DOCUMENT_ORGANIZATION_MIN_BOUNDARY_CHARS = 6_000
const ORGANIZED_DRAFT_SCHEMA_VERSION = 1
const ORGANIZED_DRAFT_EXTRACTOR_VERSION = "maotouying-organizer-2026-07-24-chunked-1"

interface OrganizedDraftMetadata {
  schemaVersion: number
  extractorVersion: string
  sourceRelativePath: string
  sourceFingerprint: FileFingerprint
  usedSourceFallback?: boolean
  createdAt: string
}

export interface ExtractAndOrganizeOptions {
  currentCase: Case
  filePath: string
  llmConfig: LlmConfig
  ocrConfig?: OcrConfig
  signal: AbortSignal
  reuseExisting?: boolean
  onProgress?: (message: string) => void
}

export interface ExtractAndOrganizeResult {
  organizedMarkdown: string
  organizedFilePath: string
  source: "cache-file" | "ocr-cache" | "fresh"
  usedSourceFallback?: boolean
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw createAppError("ABORTED", "操作已取消。")
  }
}

function fingerprintsEqual(left: FileFingerprint, right: FileFingerprint): boolean {
  return (
    left.sizeBytes === right.sizeBytes
    && left.modifiedNs === right.modifiedNs
    && left.sha256 === right.sha256
  )
}

function canReuseOrganizedDraft(
  metadata: OrganizedDraftMetadata | null,
  sourceRelativePath: string,
  sourceFingerprint: FileFingerprint,
): boolean {
  return Boolean(
    metadata
    && metadata.schemaVersion === ORGANIZED_DRAFT_SCHEMA_VERSION
    && metadata.extractorVersion === ORGANIZED_DRAFT_EXTRACTOR_VERSION
    && metadata.sourceRelativePath === sourceRelativePath
    && metadata.sourceFingerprint
    && fingerprintsEqual(metadata.sourceFingerprint, sourceFingerprint),
  )
}

function getCoverageTextLength(text: string): number {
  // OCR/PDF caches may contain verbose HTML tables. The organizer normally
  // converts those tags into Markdown, so counting markup as source content
  // makes a complete result look artificially short. Coverage should compare
  // visible text only, while treating encoded characters as one character.
  return text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:nbsp|ensp|emsp|thinsp|zwnj|zwj);/gi, "")
    .replace(/&(?:amp|lt|gt|quot|apos|#39);/gi, "x")
    .replace(/&#(?:x[\da-f]+|\d+);/gi, "x")
    .replace(/\s+/g, "")
    .length
}

function getOrganizedMarkdownCoverageError(
  sourceText: string,
  organizedMarkdown: string,
): string | null {
  const sourceLength = getCoverageTextLength(sourceText)
  if (sourceLength < ORGANIZED_MARKDOWN_MIN_CHECK_CHARS) {
    return null
  }

  const organizedLength = getCoverageTextLength(organizedMarkdown)
  if (organizedLength / sourceLength >= ORGANIZED_MARKDOWN_MIN_COVERAGE_RATIO) {
    return null
  }

  return "整理后的 Markdown 内容明显短于提取正文，已停止保存以避免遗漏。请重试或检查模型输出。"
}

export function buildDocumentOrganizationChunks(sourceText: string): string[] {
  const normalized = sourceText.trim()
  if (!normalized) {
    return []
  }

  const chunks: string[] = []
  let start = 0
  while (start < normalized.length) {
    const hardEnd = Math.min(normalized.length, start + DOCUMENT_ORGANIZATION_CHUNK_CHARS)
    let end = hardEnd
    if (hardEnd < normalized.length) {
      const paragraphEnd = normalized.lastIndexOf("\n", hardEnd)
      if (paragraphEnd >= start + DOCUMENT_ORGANIZATION_MIN_BOUNDARY_CHARS) {
        end = paragraphEnd + 1
      }
    }

    const chunk = normalized.slice(start, end).trim()
    if (chunk) {
      chunks.push(chunk)
    }
    start = end
  }

  return chunks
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
    { signal },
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

async function organizeDocumentText(
  sourceText: string,
  fileLabel: string,
  config: LlmConfig,
  signal: AbortSignal,
  onProgress?: (message: string) => void,
): Promise<string> {
  const chunks = buildDocumentOrganizationChunks(sourceText)
  if (chunks.length === 0) {
    return ""
  }

  const queue = new PQueue({ concurrency: 3 })
  let completedChunks = 0
  onProgress?.(`正文提取完成，准备整理 ${chunks.length} 段...`)

  const tasks = chunks.map((chunk, index) => queue.add(async (): Promise<string> => {
    throwIfAborted(signal)
    onProgress?.(`正在整理 ${completedChunks}/${chunks.length} 段 · 当前第 ${index + 1}/${chunks.length} 段...`)
    const organized = normalizeOrganizedDocumentMarkdown(
      await collectModelResponse(
        config,
        buildDocumentOrganizationMessages(fileLabel, chunk, {
          index: index + 1,
          total: chunks.length,
        }),
        signal,
      ),
    )
    if (!organized) {
      throw createAppError("UPSTREAM_FAILURE", `第 ${index + 1}/${chunks.length} 段未返回可用的整理结果。`, {
        hint: "请重试一次；若多次失败，请检查 LLM 设置或更换模型。",
      })
    }
    completedChunks += 1
    onProgress?.(`正在整理 ${completedChunks}/${chunks.length} 段...`)
    return organized
  }))

  const settled = await Promise.allSettled(tasks)
  const failure = settled.find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  )
  if (failure) {
    throw failure.reason
  }

  return normalizeOrganizedDocumentMarkdown(settled.flatMap((result) => (
    result.status === "fulfilled" ? result.value : []
  )).join("\n\n"))
}

export async function extractAndOrganizeDocument({
  currentCase,
  filePath,
  llmConfig,
  ocrConfig,
  signal,
  reuseExisting = true,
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
        ...(metadata?.usedSourceFallback ? { usedSourceFallback: true } : {}),
      }
    }
    onProgress?.("已有整理稿与当前源文件不匹配，正在重新整理...")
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
    onProgress: (progress) => onProgress?.(progress.message),
  })
  throwIfAborted(signal)

  const sourceText = ensureOrganizableDocumentText(draftResult.text)
  const fileLabel = relativePath(currentCase.path, filePath) ?? getFileName(filePath)
  if (draftResult.source === "cache") {
    onProgress?.("已命中正文缓存，准备整理 Markdown 结构...")
  }
  let organizedMarkdown = await organizeDocumentText(
    sourceText,
    fileLabel,
    llmConfig,
    signal,
    onProgress,
  )
  throwIfAborted(signal)

  if (!organizedMarkdown) {
    throw createAppError("UPSTREAM_FAILURE", "LLM 未返回可用的整理结果。", {
      hint: "请重试一次；若多次失败，请检查 LLM 设置或更换模型。",
    })
  }

  const coverageError = getOrganizedMarkdownCoverageError(sourceText, organizedMarkdown)
  let usedSourceFallback = false
  if (coverageError) {
    onProgress?.("模型整理结果不完整，正在保留完整提取正文...")
    organizedMarkdown = sourceText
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
    ...(usedSourceFallback ? { usedSourceFallback: true } : {}),
    createdAt: new Date().toISOString(),
  } satisfies OrganizedDraftMetadata)
  throwIfAborted(signal)

  return {
    organizedMarkdown,
    organizedFilePath,
    source: draftResult.source === "cache" ? "ocr-cache" : "fresh",
    ...(usedSourceFallback ? { usedSourceFallback: true } : {}),
  }
}
