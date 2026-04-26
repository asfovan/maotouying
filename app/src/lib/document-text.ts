import type { DocumentReadProgress } from "@/commands/documents"
import type { OcrConfig as OcrAvailabilityConfig } from "@/hooks/use-llm-config-for-ocr"
import {
  ensureSharedOcrText,
  readGlobalOcrCache,
  type SharedOcrOwner,
} from "@/lib/ocr-cache"

export const CACHE_FIRST_DIRECT_OCR_EXTENSIONS = new Set(["pdf", "docx", "jpg", "jpeg", "png"])
export const LEGACY_PREPROCESS_EXTENSIONS = new Set(["xlsx", "doc"])

export interface CaseDocumentTextReadResult {
  text: string
  source: "cache" | "ocr"
}

interface ReadCaseDocumentTextFromCacheOrSharedOcrOptions {
  casePath: string
  absoluteFilePath: string
  ocrConfig?: OcrAvailabilityConfig
  owner: SharedOcrOwner
  preferOcr?: boolean
  emptyTextFallback?: string
  bumpDataVersion?: boolean
  onCacheMiss?: () => void
  onProgress?: (progress: DocumentReadProgress) => void
}

export async function readCaseDocumentTextFromCacheOrSharedOcr(
  options: ReadCaseDocumentTextFromCacheOrSharedOcrOptions,
): Promise<CaseDocumentTextReadResult> {
  const {
    casePath,
    absoluteFilePath,
    ocrConfig,
    owner,
    preferOcr = false,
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

  const result = await ensureSharedOcrText({
    casePath,
    absoluteFilePath,
    ocrConfig,
    owner,
    preferOcr,
    emptyTextFallback,
    bumpDataVersion,
    onProgress,
  })

  return {
    text: result.text,
    source: result.fromCache ? "cache" : "ocr",
  }
}
