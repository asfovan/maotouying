import { readFile as readFsFile, readTextFileRange } from "@/commands/fs"
import { getLlmConfigForOcr } from "@/hooks/use-llm-config-for-ocr"
import {
  readCaseDocumentText,
  UNIFIED_DOCUMENT_READ_EXTENSIONS,
} from "@/lib/document-text"
import { getFileName } from "@/lib/path-utils"
import { useChatStore } from "@/stores/chat-store"
import type { AiToolDef } from "@/lib/ai-tools/registry"
import type { ToolExecutionOptions } from "@/lib/ai-tools/context"
import { getToolSpec } from "@/lib/ai-tools/definitions"
import { assertWithinCase } from "@/lib/ai-tools/shared/case-paths"
import {
  clampInteger,
  getExtension,
  getOptionalNumber,
  getRequiredString,
  sliceTextByBytes,
  throwIfAborted,
} from "@/lib/ai-tools/shared/common"

const READ_FILE_DEFAULT_LIMIT = 8192
const READ_FILE_MAX_LIMIT = 65536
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
}

function parseReadFileArgs(args: Record<string, unknown>): ReadFileArgs {
  return {
    path: getRequiredString(args, "path"),
    offset: getOptionalNumber(args, "offset"),
    limit: getOptionalNumber(args, "limit"),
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

async function readDocumentContent(
  path: string,
  casePath: string,
  options: ToolExecutionOptions = {},
): Promise<string> {
  const fileName = getFileName(path)
  const ext = getExtension(path).slice(1).toUpperCase()
  const { setOcrCachingFile, setStreamingStatusText } = useChatStore.getState()
  const updateDocumentStatus = (message: string) => {
    if (options.signal?.aborted) {
      return
    }
    options.onProgress?.(message)
    setStreamingStatusText(message)
  }

  try {
    updateDocumentStatus(`正在解析 ${ext || "文档"}：${fileName}`)
    const result = await readCaseDocumentText({
      casePath,
      absoluteFilePath: path,
      ocrConfig: getLlmConfigForOcr(),
      owner: "assistant",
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

    return result.text
  } finally {
    if (!options.signal?.aborted) {
      setOcrCachingFile(null)
    }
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
  const ext = getExtension(path).slice(1)
  const fileName = getFileName(path)

  throwIfAborted(options.signal)
  if (!UNIFIED_DOCUMENT_READ_EXTENSIONS.has(ext) && canReadTextRange(ext)) {
    options.onProgress?.(`正在读取文件片段：${fileName}`)
    const range = await readTextFileRange(path, offset, limit)
    return formatSlicedText(range)
  }

  options.onProgress?.(`正在读取文件：${fileName}`)
  const content = UNIFIED_DOCUMENT_READ_EXTENSIONS.has(ext)
    ? await readDocumentContent(path, casePath, options)
    : await readFsFile(path)
  throwIfAborted(options.signal)
  const sliced = sliceTextByBytes(content, offset, limit)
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
