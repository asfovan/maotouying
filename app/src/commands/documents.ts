import { invoke } from "@tauri-apps/api/core"
import { listen, type UnlistenFn } from "@tauri-apps/api/event"
import { createAppError } from "@/lib/app-error"
import type { EvidenceBook } from "@/types/evidence"

export interface OcrConfig {
  engine: "glm"
  apiUrl: string
  apiKey: string
  model: string
}

export interface DocumentReadResult {
  markdown: string
  usedOcr: boolean
  complete: boolean
  warnings: string[]
}

export interface DocumentReadProgress {
  requestId: string
  stage: string
  message: string
}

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
}

function createRequestId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }

  return `document-read-${Date.now()}`
}

export async function readDocumentAsMarkdown(
  path: string,
  ocrConfig?: OcrConfig,
  options: ReadDocumentOptions = {},
): Promise<DocumentReadResult> {
  const requestId = createRequestId()
  let unlisten: UnlistenFn | null = null

  if (options.signal?.aborted) {
    throw createAppError("ABORTED", "操作已取消。")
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
      void cancelDocumentRead(requestId).catch(() => {})
    }
  }

  options.signal?.addEventListener("abort", abortHandler, { once: true })

  try {
    if (options.signal?.aborted) {
      abortHandler()
      throw createAppError("ABORTED", "操作已取消。")
    }

    return await invoke<DocumentReadResult>("read_document_as_markdown", {
      path,
      casePath: options.casePath ?? null,
      requestId,
      preferOcr: options.preferOcr ?? false,
      ocrConfig: ocrConfig
        ? {
            engine: ocrConfig.engine,
            api_url: ocrConfig.apiUrl,
            api_key: ocrConfig.apiKey,
            model: ocrConfig.model,
          }
        : null,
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
    throw createAppError("ABORTED", "操作已取消。")
  }

  unlisten = await listen<DocumentReadProgress>("document-read-progress", (event) => {
    if (event.payload.requestId === requestId) {
      options.onProgress?.(event.payload)
    }
  })

  let settled = false
  const abortHandler = () => {
    if (!settled) {
      void cancelDocumentRead(requestId).catch(() => {})
    }
  }
  options.signal?.addEventListener("abort", abortHandler, { once: true })

  try {
    if (options.signal?.aborted) {
      abortHandler()
      throw createAppError("ABORTED", "操作已取消。")
    }
    return await invoke<DocumentReadResult>("read_pdf_pages_as_markdown", {
      path,
      casePath: options.casePath ?? null,
      startPage: options.startPage,
      endPage: options.endPage,
      requestId,
      preferOcr: options.preferOcr ?? false,
      ocrConfig: ocrConfig
        ? {
            engine: ocrConfig.engine,
            api_url: ocrConfig.apiUrl,
            api_key: ocrConfig.apiKey,
            model: ocrConfig.model,
          }
        : null,
    })
  } finally {
    settled = true
    options.signal?.removeEventListener("abort", abortHandler)
    unlisten?.()
  }
}

export type LlmConfigForOcr = OcrConfig

export async function cancelDocumentRead(requestId: string): Promise<void> {
  await invoke<void>("cancel_document_read", { request_id: requestId })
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
