import type { DocumentReadProgress } from "@/commands/documents"
import { getFileFingerprint, preprocessFile } from "@/commands/fs"
import {
  getOcrCacheExpectation,
  type OcrConfig as OcrAvailabilityConfig,
} from "@/hooks/use-llm-config-for-ocr"
import { createAppError, unsupportedFormatError } from "@/lib/app-error"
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
} from "@/lib/ocr-cache"

export {
  NATIVE_PARSE_EXTENSIONS,
  OCR_PATH_EXTENSIONS,
  UNIFIED_DOCUMENT_READ_EXTENSIONS,
} from "@/lib/document-read-strategy"

export interface CaseDocumentTextReadResult {
  text: string
  source: "cache" | "native" | "ocr"
}

export interface ReadCaseDocumentTextOptions {
  casePath: string
  absoluteFilePath: string
  ocrConfig?: OcrAvailabilityConfig
  owner: SharedOcrOwner
  emptyTextFallback?: string
  bumpDataVersion?: boolean
  signal?: AbortSignal
  onCacheMiss?: () => void
  onProgress?: (progress: DocumentReadProgress) => void
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAppError("ABORTED", "操作已取消。")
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
    emptyTextFallback,
    bumpDataVersion = false,
    signal,
    onCacheMiss,
    onProgress,
  } = options

  throwIfAborted(signal)
  const cached = await readGlobalOcrCache(
    casePath,
    absoluteFilePath,
    getOcrCacheExpectation(ocrConfig),
  )
  throwIfAborted(signal)
  if (cached) {
    return {
      text: cached,
      source: "cache",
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
    preferOcr: isImageOcrExtension(extension),
    emptyTextFallback,
    bumpDataVersion,
    ...(signal ? { signal } : {}),
    onProgress,
  })
  throwIfAborted(signal)

  return {
    text: result.text,
    source: result.fromCache ? "cache" : result.documentResult?.usedOcr ? "ocr" : "native",
  }
}

interface ReadCaseDocumentTextFromCacheOrSharedOcrOptions extends ReadCaseDocumentTextOptions {
  preferOcr?: boolean
}

export async function readCaseDocumentTextFromCacheOrSharedOcr(
  options: ReadCaseDocumentTextFromCacheOrSharedOcrOptions,
): Promise<CaseDocumentTextReadResult> {
  const { preferOcr: _preferOcr, ...nextOptions } = options
  return readCaseDocumentText(nextOptions)
}
