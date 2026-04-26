import type { DocumentReadProgress } from "@/commands/documents"
import { preprocessFile } from "@/commands/fs"
import type { OcrConfig as OcrAvailabilityConfig } from "@/hooks/use-llm-config-for-ocr"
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
  onCacheMiss?: () => void
  onProgress?: (progress: DocumentReadProgress) => void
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
    onCacheMiss,
    onProgress,
  } = options

  const cached = await readGlobalOcrCache(casePath, absoluteFilePath)
  if (cached) {
    return {
      text: cached,
      source: "cache",
    }
  }

  onCacheMiss?.()

  const extension = getDocumentReadExtension(absoluteFilePath)

  if (isNativeParseExtension(extension)) {
    const parsed = normalizeExtractedDocumentText(
      await preprocessFile(absoluteFilePath),
      emptyTextFallback,
    )
    if (!parsed) {
      throw new Error(`${extension.toUpperCase()} 原生解析未提取到可读文本。`)
    }

    await persistGlobalOcrCacheArtifact(casePath, absoluteFilePath, parsed, {
      reindex: true,
      bumpDataVersion,
    })

    return {
      text: parsed,
      source: "native",
    }
  }

  if (!isOcrPathExtension(extension)) {
    throw new Error(`当前文件类型不在统一文档读取策略内：.${extension || "unknown"}`)
  }

  const result = await ensureSharedOcrText({
    casePath,
    absoluteFilePath,
    ocrConfig,
    owner,
    preferOcr: isImageOcrExtension(extension),
    emptyTextFallback,
    bumpDataVersion,
    onProgress,
  })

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
