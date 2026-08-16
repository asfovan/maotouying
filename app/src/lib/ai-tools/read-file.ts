import { readFile as readFsFile, readTextFileRange } from "@/commands/fs"
import {
  getPdfPageCount,
  readPdfPagesAsMarkdown,
  type DocumentReadResult,
  type PdfPageReadCompleteness,
} from "@/commands/documents"
import { getLlmConfigForOcr } from "@/hooks/use-llm-config-for-ocr"
import {
  readCaseDocumentText,
  UNIFIED_DOCUMENT_READ_EXTENSIONS,
} from "@/lib/document-text"
import {
  beginSharedOcrBackgroundRead,
  finishSharedOcrBackgroundRead,
} from "@/lib/ocr-cache"
import { getFileExtension, getFileName, normalizePath } from "@/lib/path-utils"
import { useChatStore } from "@/stores/chat-store"
import type { AiToolDef } from "@/lib/ai-tools/registry"
import type { ToolExecutionOptions } from "@/lib/ai-tools/context"
import { getToolSpec } from "@/lib/ai-tools/definitions"
import { assertWithinCase } from "@/lib/ai-tools/shared/case-paths"
import {
  clampInteger,
  getOptionalNumber,
  getRequiredString,
  sliceTextByBytes,
  throwIfAborted,
} from "@/lib/ai-tools/shared/common"
import { pageRangesExcluding, type ToolOutcome } from "@/lib/ai-tool-outcome"

const READ_FILE_DEFAULT_LIMIT = 32768
const READ_FILE_MAX_LIMIT = 65536
const PDF_AUTO_PAGE_MODE_THRESHOLD = 50
const PDF_DEFAULT_PAGE_WINDOW = 20
// 与 Rust documents.rs 的单请求 180 秒、单窗口补救总预算 300 秒对应。
// 聊天层再留 30 秒用于 IPC、渲染与 checkpoint 回读，不能提前截断后端可完成的窗口。
// 普通聊天单次可读页窗；与 Rust OCR_BATCH_MAX_PAGES 的 OCR 临时 PDF 批次上限无关。
const PDF_MAX_PAGE_WINDOW = 32
export const CHAT_PDF_OCR_TIMEOUT_MS = 330_000
const TEXT_RANGE_READ_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "json",
  "yaml",
  "yml",
  "toml",
  "csv",
  "tsv",
  "log",
  "html",
  "htm",
  "xml",
  "css",
  "scss",
  "less",
  "js",
  "jsx",
  "ts",
  "tsx",
  "mjs",
  "cjs",
  "rs",
  "py",
  "java",
  "go",
  "rb",
  "php",
  "sh",
  "bash",
  "zsh",
  "ps1",
  "sql",
])

interface ReadFileArgs {
  path: string
  offset?: number
  limit?: number
  startPage?: number
  endPage?: number
}

function parseReadFileArgs(args: Record<string, unknown>): ReadFileArgs {
  return {
    path: getRequiredString(args, "path"),
    offset: getOptionalNumber(args, "offset"),
    limit: getOptionalNumber(args, "limit"),
    startPage: getOptionalNumber(args, "start_page"),
    endPage: getOptionalNumber(args, "end_page"),
  }
}

function formatSlicedText(sliced: { text: string; totalBytes: number; nextOffset: number }): string {
  if (sliced.nextOffset < sliced.totalBytes) {
    return `${sliced.text}\n\n[已读取 ${sliced.nextOffset}/${sliced.totalBytes} 字节，可通过 offset=${sliced.nextOffset} 继续读取]`
  }

  return sliced.text
}

function canReadTextRange(ext: string): boolean {
  return TEXT_RANGE_READ_EXTENSIONS.has(ext)
}

function clearOcrCachingStatus(fileName: string) {
  const state = useChatStore.getState()
  if (state.ocrCachingFile === fileName) {
    state.setOcrCachingFile(null)
  }
}

async function readDocumentContent(
  path: string,
  casePath: string,
  options: ToolExecutionOptions = {},
  totalPages?: number,
): Promise<string> {
  const fileName = getFileName(path)
  const ext = getFileExtension(path).toUpperCase()
  const { setOcrCachingFile, setStreamingStatus } = useChatStore.getState()
  const updateDocumentStatus = (message: string) => {
    if (options.signal?.aborted) {
      return
    }
    options.onProgress?.(message)
    if (!options.onProgress) setStreamingStatus("primary", message)
  }
  const backgroundRead = beginSharedOcrBackgroundRead(casePath, fileName)

  try {
    updateDocumentStatus(`正在解析 ${ext || "文档"}：${fileName}`)
    const result = await readCaseDocumentText({
      casePath,
      absoluteFilePath: path,
      ocrConfig: getLlmConfigForOcr(),
      owner: "assistant",
      backgroundRead,
      allowPartial: true,
      bumpDataVersion: true,
      signal: options.signal,
      onCacheMiss: () => {
        updateDocumentStatus(`正在准备 OCR/解析缓存：${fileName}`)
        if (!options.signal?.aborted) {
          setOcrCachingFile(fileName)
        }
      },
      onProgress: (progress) => {
        updateDocumentStatus(progress.message)
      },
    })
    throwIfAborted(options.signal)

    if (result.source === "cache") {
      updateDocumentStatus(`已命中 OCR 缓存：${fileName}`)
    }

    if (result.complete === false) {
      const missingPages = result.missingPages ?? []
      const warnings = result.warnings ?? []
      const missing = missingPages.length > 0
        ? `缺失页：${missingPages.join("、")}`
        : "仍有页面未完成"
      const warningText = warnings.length > 0
        ? `；${warnings.join("；")}`
        : ""
      const coveredPageRanges = totalPages && missingPages.length > 0
        ? pageRangesExcluding(1, totalPages, missingPages)
        : []
      options.setOutcome?.({
        status: "partial",
        recoveryAction: "preprocess_then_resume",
        failureKind: "ocr_incomplete",
        scope: "file",
        path,
        ...(totalPages ? { startPage: 1, endPage: totalPages, totalPages } : {}),
        ...(coveredPageRanges.length > 0 ? { coveredPageRanges } : {}),
        ...(coveredPageRanges.length > 0
          ? {
              completedPages: coveredPageRanges.reduce(
                (total, range) => total + range.endPage - range.startPage + 1,
                0,
              ),
            }
          : {}),
        ...(missingPages.length > 0 ? { missingPages } : {}),
        ...(warnings.length > 0 ? { hint: warnings.join("；") } : {}),
      })
      return `[正文提取状态：partial；${missing}${warningText}。以下内容不得视为全文。]\n\n${result.text}`
    }

    options.setOutcome?.({
      status: "completed",
      recoveryAction: "none",
      scope: "file",
      path,
      ...(totalPages
        ? {
            startPage: 1,
            endPage: totalPages,
            totalPages,
            completedPages: totalPages,
            coveredPageRanges: [{ startPage: 1, endPage: totalPages }],
          }
        : {}),
    })
    return result.text
  } finally {
    finishSharedOcrBackgroundRead(backgroundRead)
    clearOcrCachingStatus(fileName)
  }
}

async function readPdfPageContent(
  path: string,
  casePath: string,
  startPage: number,
  endPage: number,
  totalPages: number,
  completeness: PdfPageReadCompleteness,
  options: ToolExecutionOptions,
): Promise<string> {
  const fileName = getFileName(path)
  const { setOcrCachingFile, setStreamingStatus } = useChatStore.getState()
  const timeoutController = new AbortController()
  let timedOut = false
  const abortFromParent = () => timeoutController.abort()
  if (options.signal?.aborted) {
    timeoutController.abort()
  } else {
    options.signal?.addEventListener("abort", abortFromParent, { once: true })
  }
  const timeout = globalThis.setTimeout(() => {
    timedOut = true
    timeoutController.abort()
  }, CHAT_PDF_OCR_TIMEOUT_MS)
  const updateStatus = (message: string) => {
    if (!options.signal?.aborted) {
      options.onProgress?.(message)
      if (!options.onProgress) setStreamingStatus("primary", message)
    }
  }
  const backgroundRead = beginSharedOcrBackgroundRead(casePath, fileName)

  try {
    updateStatus(`正在分页读取 PDF：${fileName}（第 ${startPage}-${endPage}/${totalPages} 页）`)
    setOcrCachingFile(fileName)
    let result: DocumentReadResult
    try {
      result = await readPdfPagesAsMarkdown(path, getLlmConfigForOcr(), {
        casePath,
        startPage,
        endPage,
        completeness,
        signal: timeoutController.signal,
        onProgress: (progress) => updateStatus(progress.message),
      })
    } catch (error) {
      throwIfAborted(options.signal)
      if (!timedOut) {
        throw error
      }
      const timeoutSeconds = Math.round(CHAT_PDF_OCR_TIMEOUT_MS / 1000)
      const timeoutMessage = `PDF 第 ${startPage}-${endPage} 页 OCR 等待超过 ${timeoutSeconds} 秒，正在返回已完成页面...`
      options.onProgress?.({
        message: timeoutMessage,
        userNotice: {
          key: `pdf-ocr-timeout:${normalizePath(path)}`,
          message: `文件“${fileName}”的 OCR 在聊天读取中等待超过 ${timeoutSeconds} 秒，系统已停止继续等待，并保留了已经完成的页面。建议打开“OCR 预处理”，单独完成该文件的 OCR 后再继续提问。`,
        },
      })
      if (!options.onProgress) setStreamingStatus("primary", timeoutMessage)
      result = await readPdfPagesAsMarkdown(path, undefined, {
        casePath,
        startPage,
        endPage,
        completeness: "best_effort",
        signal: options.signal,
      })
      result = {
        ...result,
        complete: false,
        warnings: [
          ...result.warnings,
          `PDF 第 ${startPage}-${endPage} 页 OCR 等待超过 ${timeoutSeconds} 秒，本次已停止继续等待；已返回 checkpoint 中完成的页面，请勿自动重试同一页段。`,
        ],
      }
    }
    throwIfAborted(options.signal)
    const warnings = result.warnings.length > 0
      ? `\n\n[分页提取提示：${result.warnings.join("；")}]`
      : ""
    const missingPages = result.missingPages ?? []
    const coveredPageRanges = result.complete !== false
      ? [{ startPage, endPage }]
      : missingPages.length > 0
        ? pageRangesExcluding(startPage, endPage, missingPages)
        : []
    options.setOutcome?.({
      status: result.complete !== false ? "completed" : "partial",
      recoveryAction: result.complete !== false ? "none" : "preprocess_then_resume",
      ...(result.complete !== false ? {} : { failureKind: "ocr_incomplete" as const }),
      scope: "file",
      path,
      startPage,
      endPage,
      totalPages,
      completedPages: coveredPageRanges.reduce(
        (total, range) => total + range.endPage - range.startPage + 1,
        0,
      ),
      coveredPageRanges,
      ...(missingPages.length > 0 ? { missingPages } : {}),
      ...(result.warnings.length > 0 ? { hint: result.warnings.join("；") } : {}),
    })
    return [
      `[PDF 共 ${totalPages} 页，本次读取第 ${startPage}-${endPage} 页]`,
      result.complete !== false
        ? "[正文提取状态：complete]"
        : `[正文提取状态：partial；缺失页：${result.missingPages?.join("、") || "未明确"}。以下内容不得视为完整页段。]`,
      result.markdown,
      warnings,
    ].join("\n\n")
  } finally {
    finishSharedOcrBackgroundRead(backgroundRead)
    globalThis.clearTimeout(timeout)
    options.signal?.removeEventListener("abort", abortFromParent)
    clearOcrCachingStatus(fileName)
  }
}

async function executeReadFile(
  args: ReadFileArgs,
  casePath: string,
  options: ToolExecutionOptions = {},
): Promise<string> {
  options.onProgress?.(`正在定位文件：${getFileName(args.path)}`)
  throwIfAborted(options.signal)
  const path = await assertWithinCase(args.path, casePath)
  const offset = clampInteger(args.offset, 0, 0, Number.MAX_SAFE_INTEGER)
  const limit = clampInteger(args.limit, READ_FILE_DEFAULT_LIMIT, 1, READ_FILE_MAX_LIMIT)
  const ext = getFileExtension(path)
  const fileName = getFileName(path)
  let pdfTotalPages: number | undefined

  throwIfAborted(options.signal)
  if (!UNIFIED_DOCUMENT_READ_EXTENSIONS.has(ext) && canReadTextRange(ext)) {
    options.onProgress?.(`正在读取文件片段：${fileName}`)
    const range = await readTextFileRange(path, offset, limit)
    options.setOutcome?.({
      status: "completed",
      recoveryAction: "none",
      scope: "file",
      path,
      startByte: offset,
      endByte: range.nextOffset,
      totalBytes: range.totalBytes,
      payloadComplete: range.nextOffset >= range.totalBytes,
    })
    return formatSlicedText(range)
  }

  if (ext === "pdf") {
    const totalPages = await getPdfPageCount(path)
    pdfTotalPages = totalPages
    const explicitPageRange = args.startPage !== undefined || args.endPage !== undefined
    if (explicitPageRange || totalPages > PDF_AUTO_PAGE_MODE_THRESHOLD) {
      const requestedStart = args.startPage ?? (
        args.endPage === undefined
          ? 1
          : Math.max(1, Math.trunc(args.endPage) - PDF_DEFAULT_PAGE_WINDOW + 1)
      )
      const startPage = clampInteger(requestedStart, 1, 1, totalPages)
      const requestedEnd = args.endPage ?? (startPage + PDF_DEFAULT_PAGE_WINDOW - 1)
      const endPage = clampInteger(
        requestedEnd,
        Math.min(totalPages, startPage + PDF_DEFAULT_PAGE_WINDOW - 1),
        startPage,
        Math.min(totalPages, startPage + PDF_MAX_PAGE_WINDOW - 1),
      )
      let pageOutcome: ToolOutcome | undefined
      const content = await readPdfPageContent(
        path,
        casePath,
        startPage,
        endPage,
        totalPages,
        explicitPageRange ? "required" : "best_effort",
        {
          ...options,
          setOutcome: (outcome) => {
            pageOutcome = outcome
          },
        },
      )
      const sliced = sliceTextByBytes(content, offset, limit)
      if (pageOutcome) {
        options.setOutcome?.({
          ...pageOutcome,
          payloadComplete: sliced.nextOffset >= sliced.totalBytes,
        })
      }
      const continuation = endPage < totalPages
        ? `\n\n[后续可用 start_page=${endPage + 1}、end_page=${Math.min(totalPages, endPage + PDF_DEFAULT_PAGE_WINDOW)} 继续读取]`
        : ""
      return `${formatSlicedText(sliced)}${continuation}`
    }
  }

  options.onProgress?.(`正在读取文件：${fileName}`)
  let documentOutcome: ToolOutcome | undefined
  const content = UNIFIED_DOCUMENT_READ_EXTENSIONS.has(ext)
    ? await readDocumentContent(path, casePath, {
        ...options,
        setOutcome: (outcome) => {
          documentOutcome = outcome
        },
      }, pdfTotalPages)
    : await readFsFile(path)
  throwIfAborted(options.signal)
  const sliced = sliceTextByBytes(content, offset, limit)
  if (documentOutcome) {
    options.setOutcome?.({
      ...documentOutcome,
      ...(!documentOutcome.totalPages
        ? {
            startByte: offset,
            endByte: sliced.nextOffset,
            totalBytes: sliced.totalBytes,
          }
        : {}),
      payloadComplete: sliced.nextOffset >= sliced.totalBytes,
    })
  } else if (!UNIFIED_DOCUMENT_READ_EXTENSIONS.has(ext)) {
    options.setOutcome?.({
      status: "completed",
      recoveryAction: "none",
      scope: "file",
      path,
      startByte: offset,
      endByte: sliced.nextOffset,
      totalBytes: sliced.totalBytes,
      payloadComplete: sliced.nextOffset >= sliced.totalBytes,
    })
  }
  return formatSlicedText(sliced)
}

const spec = getToolSpec("read_file")

export const readFileTool: AiToolDef<Record<string, unknown>, string> = {
  name: "read_file",
  description: spec.function.description,
  parameters: spec.function.parameters,
  permissions: ["read_case"],
  toolsets: ["general_chat"],
  execute: (args, ctx) => executeReadFile(parseReadFileArgs(args), ctx.casePath, ctx),
}
