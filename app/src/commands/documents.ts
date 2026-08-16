import { invoke } from "@tauri-apps/api/core"
import { listen, type UnlistenFn } from "@tauri-apps/api/event"
import { CANCELLED_MESSAGE, createAppError } from "@/lib/app-error"
import type { EvidenceBook } from "@/types/evidence"

import type { OcrConfig } from "@/hooks/use-llm-config-for-ocr"
import { createRequestId as createUniqueRequestId } from "@/lib/request-id"

export type { OcrConfig } from "@/hooks/use-llm-config-for-ocr"

export interface DocumentReadResult {
  markdown: string
  usedOcr: boolean
  complete: boolean
  warnings: string[]
  ocrBackends?: string[]
  missingPages?: number[]
  checkpointHitPages?: number[]
  diagnostics?: PdfReadDiagnostics
}

export interface PdfReadDiagnostics {
  requestedPages: number
  checkpointHitPages: number
  nativePagesExtracted: number
  ocrBatchTasks: number
  ocrPagesPersisted: number
  multiPageBoundaryCompleteBatches: number
  multiPageBoundaryIncompleteBatches: number
  singlePageRetryAttempts: number
  singlePageRetrySuccesses: number
  elapsedMs: number
}

export interface DocumentReadProgress {
  requestId: string
  stage: string
  message: string
  completedPages?: number
  totalPages?: number
  elapsedMs?: number
}

export const DOCUMENT_READ_PROGRESS_FIELD_NAMES = [
  "requestId",
  "stage",
  "message",
  "completedPages",
  "totalPages",
  "elapsedMs",
] as const

export interface BuildEvidencePrintPdfSkippedFile {
  path: string
  reason: string
}

export interface BuildEvidencePrintPdfResult {
  outputPath: string
  includedCount: number
  totalPages: number
  skippedFiles: BuildEvidencePrintPdfSkippedFile[]
}

export interface BuildEvidenceCatalogPdfResult {
  outputPath: string
  totalPages: number
}

export interface ReadDocumentOptions {
  casePath?: string
  onProgress?: (progress: DocumentReadProgress) => void
  preferOcr?: boolean
  signal?: AbortSignal
}

export interface ReadPdfPagesOptions extends ReadDocumentOptions {
  startPage: number
  endPage: number
  completeness?: PdfPageReadCompleteness
}

export type PdfPageReadCompleteness = "best_effort" | "required"

function createRequestId() {
  return createUniqueRequestId("document-read")
}

export function serializeOcrConfig(ocrConfig: OcrConfig | undefined) {
  if (!ocrConfig) {
    return null
  }

  const glm = ocrConfig.glm ?? (
    ocrConfig.engine === "glm" && ocrConfig.apiKey
      ? {
          engine: "glm" as const,
          apiUrl: ocrConfig.apiUrl ?? "",
          apiKey: ocrConfig.apiKey,
          model: ocrConfig.model ?? "",
        }
      : undefined
  )
  const acceptedBackends = ocrConfig.acceptedBackends ?? (
    glm?.model ? [`glm:${glm.model}`] : []
  )

  return {
    accepted_backends: acceptedBackends,
    glm: glm
      ? {
          api_url: glm.apiUrl,
          api_key: glm.apiKey,
          model: glm.model,
        }
      : null,
    baidu: ocrConfig.baidu
      ? {
          api_key: ocrConfig.baidu.apiKey,
          secret_key: ocrConfig.baidu.secretKey,
          mode: ocrConfig.baidu.mode,
        }
      : null,
  }
}

export async function readDocumentAsMarkdown(
  path: string,
  ocrConfig?: OcrConfig,
  options: ReadDocumentOptions = {},
): Promise<DocumentReadResult> {
  const requestId = createRequestId()
  let unlisten: UnlistenFn | null = null

  if (options.signal?.aborted) {
    throw createAppError("ABORTED", CANCELLED_MESSAGE)
  }

  unlisten = await listen<DocumentReadProgress>("document-read-progress", (event) => {
    if (event.payload.requestId !== requestId) {
      return
    }

    options.onProgress?.(event.payload)
  })

  let settled = false
  const abortHandler = () => {
    if (!settled) {
      void cancelDocumentRead(requestId).catch((error) => {
        console.warn("Failed to cancel document read:", error)
      })
    }
  }

  options.signal?.addEventListener("abort", abortHandler, { once: true })

  try {
    if (options.signal?.aborted) {
      abortHandler()
      throw createAppError("ABORTED", CANCELLED_MESSAGE)
    }

    return await invoke<DocumentReadResult>("read_document_as_markdown", {
      path,
      casePath: options.casePath ?? null,
      requestId,
      preferOcr: options.preferOcr ?? false,
      ocrConfig: serializeOcrConfig(ocrConfig),
    })
  } finally {
    settled = true
    options.signal?.removeEventListener("abort", abortHandler)
    unlisten?.()
  }
}

export async function readPdfPagesAsMarkdown(
  path: string,
  ocrConfig: OcrConfig | undefined,
  options: ReadPdfPagesOptions,
): Promise<DocumentReadResult> {
  const requestId = createRequestId()
  let unlisten: UnlistenFn | null = null

  if (options.signal?.aborted) {
    throw createAppError("ABORTED", CANCELLED_MESSAGE)
  }

  unlisten = await listen<DocumentReadProgress>("document-read-progress", (event) => {
    if (event.payload.requestId === requestId) {
      options.onProgress?.(event.payload)
    }
  })

  let settled = false
  const abortHandler = () => {
    if (!settled) {
      void cancelDocumentRead(requestId).catch((error) => {
        console.warn("Failed to cancel document read:", error)
      })
    }
  }
  options.signal?.addEventListener("abort", abortHandler, { once: true })

  try {
    if (options.signal?.aborted) {
      abortHandler()
      throw createAppError("ABORTED", CANCELLED_MESSAGE)
    }
    return await invoke<DocumentReadResult>("read_pdf_pages_as_markdown", {
      path,
      casePath: options.casePath ?? null,
      startPage: options.startPage,
      endPage: options.endPage,
      completeness: options.completeness ?? "best_effort",
      requestId,
      preferOcr: options.preferOcr ?? false,
      ocrConfig: serializeOcrConfig(ocrConfig),
    })
  } finally {
    settled = true
    options.signal?.removeEventListener("abort", abortHandler)
    unlisten?.()
  }
}

export type LlmConfigForOcr = OcrConfig

export async function cancelDocumentRead(requestId: string): Promise<void> {
  await invoke<void>("cancel_document_read", { requestId })
}

export async function getPdfPageCount(path: string): Promise<number> {
  return invoke<number>("get_pdf_page_count", { path })
}

export async function buildEvidencePrintPdf(
  inputPaths: string[],
  outputPath: string,
): Promise<BuildEvidencePrintPdfResult> {
  return invoke<BuildEvidencePrintPdfResult>("build_evidence_print_pdf", {
    inputPaths,
    outputPath,
  })
}

export async function buildEvidenceCatalogPdf(
  book: EvidenceBook,
  outputPath: string,
): Promise<BuildEvidenceCatalogPdfResult> {
  return invoke<BuildEvidenceCatalogPdfResult>("build_evidence_catalog_pdf", {
    book,
    outputPath,
  })
}
