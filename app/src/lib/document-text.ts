import type { DocumentReadProgress } from "@/commands/documents"
import { getFileFingerprint, preprocessFile } from "@/commands/fs"
import {
  getOcrCacheExpectation,
  type OcrConfig as OcrAvailabilityConfig,
} from "@/hooks/use-llm-config-for-ocr"
import { CANCELLED_MESSAGE, createAppError, unsupportedFormatError } from "@/lib/app-error"
import { convertHtmlTablesToMarkdown } from "@/lib/html-table-to-markdown"
import {
  getDocumentReadExtension,
  isImageOcrExtension,
  isNativeParseExtension,
  isOcrPathExtension,
  normalizeExtractedDocumentText,
} from "@/lib/document-read-strategy"
import {
  ensureSharedOcrText,
  persistGlobalOcrCacheArtifact,
  readGlobalOcrCache,
  type SharedOcrOwner,
  type SharedOcrBackgroundReadHandle,
} from "@/lib/ocr-cache"

export {
  NATIVE_PARSE_EXTENSIONS,
  OCR_PATH_EXTENSIONS,
  UNIFIED_DOCUMENT_READ_EXTENSIONS,
} from "@/lib/document-read-strategy"

export interface CaseDocumentTextReadResult {
  text: string
  source: "cache" | "native" | "ocr"
  complete: boolean
  warnings: string[]
  missingPages: number[]
}

export interface ReadCaseDocumentTextOptions {
  casePath: string
  absoluteFilePath: string
  ocrConfig?: OcrAvailabilityConfig
  owner: SharedOcrOwner
  backgroundRead?: SharedOcrBackgroundReadHandle | null
  emptyTextFallback?: string
  bumpDataVersion?: boolean
  preferOcr?: boolean
  allowPartial?: boolean
  signal?: AbortSignal
  onCacheMiss?: () => void
  onProgress?: (progress: DocumentReadProgress) => void
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAppError("ABORTED", CANCELLED_MESSAGE)
  }
}

export async function readCaseDocumentText(
  options: ReadCaseDocumentTextOptions,
): Promise<CaseDocumentTextReadResult> {
  const {
    casePath,
    absoluteFilePath,
    ocrConfig,
    owner,
    backgroundRead,
    emptyTextFallback,
    bumpDataVersion = false,
    preferOcr,
    allowPartial = false,
    signal,
    onCacheMiss,
    onProgress,
  } = options

  throwIfAborted(signal)
  const cached = await readGlobalOcrCache(
    casePath,
    absoluteFilePath,
    getOcrCacheExpectation(ocrConfig),
    signal,
  )
  throwIfAborted(signal)
  if (cached) {
    return {
      // 存量缓存可能是转换器修好之前写入的，仍带 raw HTML 表格。转换是幂等的，
      // 且无表格时走快速路径（实测 0.09 ms），因此这里统一再过一次——否则
      // 整理流程读到的仍是 HTML，会重演"整段覆盖率不达标"的失败。
      text: convertHtmlTablesToMarkdown(cached),
      source: "cache",
      complete: true,
      warnings: [],
      missingPages: [],
    }
  }

  onCacheMiss?.()
  throwIfAborted(signal)

  const extension = getDocumentReadExtension(absoluteFilePath)

  if (isNativeParseExtension(extension)) {
    const sourceFingerprint = await getFileFingerprint(absoluteFilePath)
    onProgress?.({
      requestId: "native",
      stage: "native-parse",
      message: `正在解析 ${extension.toUpperCase()} 正文...`,
    })
    throwIfAborted(signal)
    const parsed = normalizeExtractedDocumentText(
      await preprocessFile(absoluteFilePath),
      emptyTextFallback,
    )
    throwIfAborted(signal)
    if (!parsed) {
      throw createAppError(
        "FILE_IO",
        `${extension.toUpperCase()} 原生解析未提取到可读文本。`,
        { hint: "请检查文件是否损坏，或尝试用 Word/WPS 重新另存。" },
      )
    }

    await persistGlobalOcrCacheArtifact(casePath, absoluteFilePath, parsed, {
      reindex: true,
      bumpDataVersion,
      sourceFingerprint,
      ...(signal ? { signal } : {}),
    })
    throwIfAborted(signal)

    return {
      text: parsed,
      source: "native",
      complete: true,
      warnings: [],
      missingPages: [],
    }
  }

  if (!isOcrPathExtension(extension)) {
    throw unsupportedFormatError(extension)
  }

  const result = await ensureSharedOcrText({
    casePath,
    absoluteFilePath,
    ocrConfig,
    owner,
    backgroundRead,
    preferOcr: preferOcr ?? isImageOcrExtension(extension),
    emptyTextFallback,
    bumpDataVersion,
    ...(signal ? { signal } : {}),
    onProgress,
  })
  throwIfAborted(signal)

  const readResult: CaseDocumentTextReadResult = {
    text: result.text,
    source: result.fromCache ? "cache" : result.documentResult?.usedOcr ? "ocr" : "native",
    complete: result.documentResult?.complete ?? true,
    warnings: result.documentResult?.warnings ?? [],
    missingPages: result.documentResult?.missingPages ?? [],
  }
  if (!readResult.complete && !allowPartial) {
    const missingLabel = readResult.missingPages.length > 0
      ? `第 ${readResult.missingPages.join("、")} 页`
      : "部分页面"
    throw createAppError(
      "FILE_IO",
      `文档正文未完整提取：${missingLabel}仍缺失。`,
      {
        hint: readResult.warnings.join("；") || "已保留完成页面，可从原文件继续执行“提取正文”补齐。",
      },
    )
  }
  return readResult
}

export async function readCaseDocumentTextFromCacheOrSharedOcr(
  options: ReadCaseDocumentTextOptions,
): Promise<CaseDocumentTextReadResult> {
  return readCaseDocumentText(options)
}
