import { createDirectory, fileExists, readFile, writeFile } from "@/commands/fs"
import type { OcrConfig } from "@/hooks/use-llm-config-for-ocr"
import {
  buildDocumentOrganizationMessages,
  ensureOrganizableDocumentText,
  normalizeOrganizedDocumentMarkdown,
} from "@/lib/document-organizer"
import { getDocumentReadExtension } from "@/lib/document-read-strategy"
import { readCaseDocumentText } from "@/lib/document-text"
import { buildDocumentDraftPath } from "@/lib/ocr-draft"
import { getFileName, joinPath, relativePath } from "@/lib/path-utils"
import { streamChat, type ChatMessage } from "@/lib/llm-client"
import type { LlmConfig } from "@/stores/app-store"
import type { Case } from "@/types/case"

const DIRECT_TEXT_EXTENSIONS = new Set(["md", "markdown", "txt"])
const ORGANIZED_MARKDOWN_MIN_COVERAGE_RATIO = 0.6
const ORGANIZED_MARKDOWN_MIN_CHECK_CHARS = 200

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
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new Error("aborted")
  }
}

function getCoverageTextLength(text: string): number {
  return text.replace(/\s+/g, "").length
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
    throw new Error("模型整理正文时达到长度限制，当前输出可能不完整。已停止保存，请调小上下文后重试。")
  }

  return response.trim()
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

  if (DIRECT_TEXT_EXTENSIONS.has(extension)) {
    onProgress?.("源文件已是 Markdown/TXT，跳过正文整理...")
    const directMarkdown = await readFile(filePath)
    throwIfAborted(signal)
    if (!directMarkdown.trim()) {
      throw new Error("源文件正文为空，无法执行文档脱敏。")
    }

    return {
      organizedMarkdown: directMarkdown,
      organizedFilePath: filePath,
      source: "fresh",
    }
  }

  const organizedFilePath = buildDocumentDraftPath(currentCase.path, filePath)
  if (reuseExisting && await fileExists(organizedFilePath)) {
    onProgress?.("已命中整理后文档，跳过整理...")
    const organizedMarkdown = await readFile(organizedFilePath)
    throwIfAborted(signal)
    if (!organizedMarkdown.trim()) {
      throw new Error("整理后文档内容为空，请检查或删除该文件后重试。")
    }

    return {
      organizedMarkdown,
      organizedFilePath,
      source: "cache-file",
    }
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
  onProgress?.(
    draftResult.source === "cache"
      ? "已命中正文缓存，正在整理 Markdown 结构..."
      : "正文提取完成，正在整理 Markdown 结构...",
  )

  const fileLabel = relativePath(currentCase.path, filePath) ?? getFileName(filePath)
  const organizedMarkdown = normalizeOrganizedDocumentMarkdown(
    await collectModelResponse(
      llmConfig,
      buildDocumentOrganizationMessages(fileLabel, sourceText),
      signal,
    ),
  )
  throwIfAborted(signal)

  if (!organizedMarkdown) {
    throw new Error("LLM 未返回可用的整理结果，请重试。")
  }

  const coverageError = getOrganizedMarkdownCoverageError(sourceText, organizedMarkdown)
  if (coverageError) {
    throw new Error(coverageError)
  }

  onProgress?.("正在保存整理后正文...")
  await createDirectory(joinPath(currentCase.path, "drafts"))
  throwIfAborted(signal)
  await writeFile(organizedFilePath, organizedMarkdown)
  throwIfAborted(signal)

  return {
    organizedMarkdown,
    organizedFilePath,
    source: draftResult.source === "cache" ? "ocr-cache" : "fresh",
  }
}
