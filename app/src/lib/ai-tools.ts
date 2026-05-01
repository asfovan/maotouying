import {
  canonicalizePath,
  listDirectoryEntries,
  readFile,
  readTextFileRange,
  searchInDirectory,
  type SearchDirectoryResult,
} from "@/commands/fs"
import { getLlmConfigForOcr } from "@/hooks/use-llm-config-for-ocr"
import {
  readCaseDocumentText,
  UNIFIED_DOCUMENT_READ_EXTENSIONS,
} from "@/lib/document-text"
import { useAppStore } from "@/stores/app-store"
import type { FileNode } from "@/types/case"
import {
  dirname,
  getFileName,
  joinPath,
  normalizePath,
  relativePath,
  resolvePath,
} from "@/lib/path-utils"
import { useChatStore, type MessageReference, type ToolCallRecord } from "@/stores/chat-store"
import type { ToolDefinition, ToolCallRequest } from "@/lib/llm-client"

const READ_FILE_DEFAULT_LIMIT = 8192
const READ_FILE_MAX_LIMIT = 65536
const LIST_DEFAULT_MAX_ENTRIES = 100
const LIST_MAX_ENTRIES = 500
const SEARCH_DEFAULT_MAX_RESULTS = 50
const SEARCH_MAX_RESULTS = 200
const DIRECTORY_PREVIEW_LIMIT = 20
const FILE_PATH_WITH_EXTENSION = /^(.*?\.[A-Za-z0-9]{1,8})(?:[\s\u3000].*)?$/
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

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "read_file",
      description: "读取案件目录内某个文件的文本内容。PDF / DOCX / DOC / XLS / XLSX / JPG / PNG 会按能力自动提取正文。大文件可通过 offset + limit 分段读取。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "文件路径，支持绝对路径或相对当前案件目录的路径" },
          offset: { type: "integer", description: "起始字节偏移，默认 0", default: 0 },
          limit: { type: "integer", description: "最多读取字节数，默认 8192，上限 65536", default: 8192 },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_directory",
      description: "列出案件目录下某个目录的文件和子目录。默认浅列（不递归）。返回每项的名称、类型、大小、扩展名。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "目录路径，支持绝对路径或相对当前案件目录的路径" },
          recursive: { type: "boolean", description: "是否递归列出子目录，默认 false", default: false },
          max_entries: { type: "integer", description: "最多返回条目数，默认 100，上限 500", default: 100 },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_in_directory",
      description: "在案件目录下的某个目录中，使用关键词或正则表达式搜索文件内容。返回每个命中的文件路径、行号、上下文。对 PDF/DOCX 会先自动转文本再搜索。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "搜索范围目录路径，支持绝对路径或相对当前案件目录的路径" },
          query: { type: "string", description: "搜索关键词或正则表达式" },
          case_sensitive: { type: "boolean", description: "是否区分大小写，默认 false", default: false },
          max_results: { type: "integer", description: "最多返回命中数，默认 50，上限 200", default: 50 },
        },
        required: ["path", "query"],
      },
    },
  },
]

interface ReadFileArgs {
  path: string
  offset?: number
  limit?: number
}

interface ListDirectoryArgs {
  path: string
  recursive?: boolean
  max_entries?: number
}

interface SearchDirectoryArgs {
  path: string
  query: string
  case_sensitive?: boolean
  max_results?: number
}

interface DirectoryListingEntry {
  name: string
  path: string
  type: "file" | "dir"
  size?: number
  ext?: string
}

async function tryCanonicalize(path: string): Promise<string | null> {
  try {
    return await canonicalizePath(path)
  } catch {
    return null
  }
}

function buildFallbackRelativePaths(normalizedInputPath: string): string[] {
  if (!normalizedInputPath || isAbsolutePath(normalizedInputPath)) {
    return []
  }

  const cleaned = normalizedInputPath.replace(/^\/+/, "")
  const candidates = new Set<string>([cleaned])

  if (!cleaned.startsWith("materials/")) {
    candidates.add(`materials/${cleaned}`)
  }

  if (!cleaned.startsWith("evidence/")) {
    candidates.add(`evidence/${cleaned}`)
  }

  if (!cleaned.startsWith("notes/")) {
    candidates.add(`notes/${cleaned}`)
  }

  if (!cleaned.startsWith("drafts/")) {
    candidates.add(`drafts/${cleaned}`)
  }

  if (!cleaned.startsWith("exports/")) {
    candidates.add(`exports/${cleaned}`)
  }

  return Array.from(candidates)
}

function flattenNodes(
  nodes: FileNode[],
  entries: Array<{ path: string; is_dir: boolean }> = [],
): Array<{ path: string; is_dir: boolean }> {
  for (const node of nodes) {
    entries.push({
      path: normalizePath(node.path),
      is_dir: node.is_dir,
    })

    if (node.children?.length) {
      flattenNodes(node.children, entries)
    }
  }

  return entries
}

function findCasePathFallback(
  normalizedInputPath: string,
  casePath: string,
): string | null {
  if (!normalizedInputPath || isAbsolutePath(normalizedInputPath)) {
    return null
  }

  const normalizedCasePath = normalizePath(casePath).replace(/\/+$/, "")
  const activeCase = useAppStore.getState().currentCase
  const activeCasePath = activeCase ? normalizePath(activeCase.path).replace(/\/+$/, "") : null
  const tree = useAppStore.getState().fileTree
  if (activeCasePath !== normalizedCasePath || tree.length === 0) {
    return null
  }

  const cleaned = normalizedInputPath.replace(/^\/+/, "")
  const entries = flattenNodes(tree)
    .map((entry) => ({
      ...entry,
      relative: relativePath(normalizedCasePath, entry.path) ?? entry.path,
    }))
    .sort((a, b) => a.relative.length - b.relative.length)

  const directMatch = entries.find((entry) => entry.relative === cleaned)
  if (directMatch) {
    return directMatch.path
  }

  const suffixMatch = entries.find(
    (entry) => entry.relative.endsWith(`/${cleaned}`) || getFileName(entry.relative) === cleaned,
  )
  return suffixMatch?.path ?? null
}

export async function assertWithinCase(path: string, casePath: string): Promise<string> {
  const normalizedInputPath = normalizeToolPathInput(path, casePath)
  const targetCandidates = isAbsolutePath(normalizedInputPath)
    ? [normalizedInputPath]
    : buildFallbackRelativePaths(normalizedInputPath).map((candidate) => joinPath(casePath, candidate))
  const resolvedCasePathRaw = await canonicalizePath(casePath)
  let resolvedTargetPathRaw: string | null = null

  for (const candidate of targetCandidates) {
    resolvedTargetPathRaw = await tryCanonicalize(candidate)
    if (resolvedTargetPathRaw) {
      break
    }
  }

  if (!resolvedTargetPathRaw) {
    const fallbackPath = findCasePathFallback(normalizedInputPath, casePath)
    if (fallbackPath) {
      resolvedTargetPathRaw = await tryCanonicalize(fallbackPath)
    }
  }

  if (!resolvedTargetPathRaw) {
    throw new Error(`路径不存在：${normalizedInputPath}`)
  }

  const resolvedCasePath = resolvePath(normalizePath(resolvedCasePathRaw)).replace(/\/+$/, "")
  const resolvedTargetPath = resolvePath(normalizePath(resolvedTargetPathRaw)).replace(/\/+$/, "")

  if (
    resolvedTargetPath !== resolvedCasePath &&
    !resolvedTargetPath.startsWith(`${resolvedCasePath}/`)
  ) {
    throw new Error("路径越权：只能读取当前案件目录内的文件")
  }

  return resolvedTargetPath
}

function isAbsolutePath(path: string): boolean {
  return /^([A-Za-z]:\/|\/)/.test(path)
}

function normalizeToolPathInput(inputPath: string, casePath: string): string {
  let normalized = normalizePath(inputPath)
    .split("\n")[0]
    .trim()

  const normalizedCasePath = normalizePath(casePath)
  const casePathIndex = normalized.indexOf(normalizedCasePath)
  if (casePathIndex >= 0) {
    normalized = normalized.slice(casePathIndex)
  }

  normalized = normalized
    .replace(/[`"'“”‘’]/g, "")
    .replace(/^@+/, "")
    .replace(/[，。！？；：）)]*$/g, "")
    .trim()

  const fileMatch = normalized.match(FILE_PATH_WITH_EXTENSION)
  if (fileMatch?.[1]) {
    return fileMatch[1]
  }

  return normalized
}

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback
  }

  return Math.min(Math.max(Math.trunc(value), min), max)
}

function getExtension(path: string): string {
  const name = getFileName(path)
  const dotIndex = name.lastIndexOf(".")
  return dotIndex >= 0 ? name.slice(dotIndex).toLowerCase() : ""
}

function flattenDirectoryTree(
  nodes: FileNode[],
  casePath: string,
  recursive: boolean,
  entries: DirectoryListingEntry[] = [],
): DirectoryListingEntry[] {
  for (const node of nodes) {
    entries.push({
      name: node.name,
      path: relativePath(casePath, node.path) ?? normalizePath(node.path),
      type: node.is_dir ? "dir" : "file",
      size: node.size,
      ext: node.is_dir ? undefined : getExtension(node.path),
    })

    if (recursive && node.children?.length) {
      flattenDirectoryTree(node.children, casePath, true, entries)
    }
  }

  return entries
}

function sliceTextByBytes(content: string, offset: number, limit: number): {
  text: string
  totalBytes: number
  nextOffset: number
} {
  const bytes = textEncoder.encode(content)
  const clampedOffset = Math.min(Math.max(offset, 0), bytes.length)
  const end = Math.min(clampedOffset + limit, bytes.length)

  return {
    text: textDecoder.decode(bytes.slice(clampedOffset, end)),
    totalBytes: bytes.length,
    nextOffset: end,
  }
}

function formatBytes(size?: number): string {
  if (typeof size !== "number" || !Number.isFinite(size)) {
    return "大小未知"
  }

  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

function parseToolArguments(argumentsText: string): Record<string, unknown> {
  if (!argumentsText.trim()) {
    return {}
  }

  const parsed = JSON.parse(argumentsText) as unknown
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("工具参数必须是 JSON 对象")
  }
  return parsed as Record<string, unknown>
}

function safeParseToolArguments(argumentsText: string): Record<string, unknown> {
  try {
    return parseToolArguments(argumentsText)
  } catch {
    return { _raw: argumentsText }
  }
}

interface ToolExecutionOptions {
  signal?: AbortSignal
  onProgress?: (message: string) => void
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error("aborted")
  }
}

function getRequiredString(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`工具参数缺失或无效：${key}`)
  }
  return value
}

function getOptionalNumber(args: Record<string, unknown>, key: string): number | undefined {
  const value = args[key]
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function parseReadFileArgs(args: Record<string, unknown>): ReadFileArgs {
  return {
    path: getRequiredString(args, "path"),
    offset: getOptionalNumber(args, "offset"),
    limit: getOptionalNumber(args, "limit"),
  }
}

function parseListDirectoryArgs(args: Record<string, unknown>): ListDirectoryArgs {
  return {
    path: getRequiredString(args, "path"),
    recursive: args.recursive === true,
    max_entries: getOptionalNumber(args, "max_entries"),
  }
}

function parseSearchDirectoryArgs(args: Record<string, unknown>): SearchDirectoryArgs {
  return {
    path: getRequiredString(args, "path"),
    query: getRequiredString(args, "query"),
    case_sensitive: args.case_sensitive === true,
    max_results: getOptionalNumber(args, "max_results"),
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
    : await readFile(path)
  throwIfAborted(options.signal)
  const sliced = sliceTextByBytes(content, offset, limit)
  return formatSlicedText(sliced)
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
      const message = `已命中 OCR 缓存：${fileName}`
      updateDocumentStatus(message)
    }

    return result.text
  } finally {
    if (!options.signal?.aborted) {
      setOcrCachingFile(null)
    }
  }
}

async function executeListDirectory(
  args: ListDirectoryArgs,
  casePath: string,
  options: ToolExecutionOptions = {},
): Promise<string> {
  const path = await assertWithinCase(args.path, casePath)
  const recursive = args.recursive === true
  const maxEntries = clampInteger(args.max_entries, LIST_DEFAULT_MAX_ENTRIES, 1, LIST_MAX_ENTRIES)
  options.onProgress?.(
    recursive ? `正在扫描目录：${getFileName(path)}` : `正在读取目录：${getFileName(path)}`,
  )
  throwIfAborted(options.signal)
  const result = await listDirectoryEntries(path, {
    recursive,
    maxEntries,
    maxDepth: recursive ? 8 : 1,
  })
  throwIfAborted(options.signal)
  const entries = flattenDirectoryTree(result.entries, casePath, false)

  return JSON.stringify(
    {
      entries,
      truncated: result.truncated,
      total: result.total,
    },
    null,
    2,
  )
}

async function executeSearchDirectory(
  args: SearchDirectoryArgs,
  casePath: string,
  options: ToolExecutionOptions = {},
): Promise<string> {
  const path = await assertWithinCase(args.path, casePath)
  const maxResults = clampInteger(
    args.max_results,
    SEARCH_DEFAULT_MAX_RESULTS,
    1,
    SEARCH_MAX_RESULTS,
  )
  options.onProgress?.(`正在搜索目录：${getFileName(path)}，文件较多时可能需要一些时间`)
  throwIfAborted(options.signal)
  const result = await searchInDirectory(
    path,
    args.query,
    args.case_sensitive === true,
    maxResults,
    casePath,
    {
      signal: options.signal,
      onProgress: options.onProgress,
    },
  )
  throwIfAborted(options.signal)

  const normalized: SearchDirectoryResult = {
    ...result,
    matches: result.matches.map((match) => ({
      ...match,
      file: relativePath(casePath, match.file) ?? normalizePath(match.file),
    })),
    skipped_files: result.skipped_files.map((item) => ({
      ...item,
      path: relativePath(casePath, item.path) ?? normalizePath(item.path),
    })),
  }

  return JSON.stringify(normalized, null, 2)
}

export async function executeToolCall(
  call: Pick<ToolCallRequest, "function"> | { name: string; arguments: Record<string, unknown> },
  casePath: string,
  options: ToolExecutionOptions = {},
): Promise<string> {
  const name = "function" in call ? call.function.name : call.name
  const args = "function" in call ? parseToolArguments(call.function.arguments) : call.arguments

  switch (name) {
    case "read_file":
      return executeReadFile(parseReadFileArgs(args), casePath, options)
    case "list_directory":
      return executeListDirectory(parseListDirectoryArgs(args), casePath, options)
    case "search_in_directory":
      return executeSearchDirectory(parseSearchDirectoryArgs(args), casePath, options)
    default:
      throw new Error(`未知工具：${name}`)
  }
}

export async function buildMentionContext(
  mentions: MessageReference[],
  casePath: string,
  onProgress?: (message: string) => void,
): Promise<string> {
  if (mentions.length === 0) {
    return ""
  }

  const lines = ["用户在本轮提到了以下路径，你可以按需通过工具读取："]

  for (const mention of mentions) {
    const path = await assertWithinCase(mention.path, casePath)
    const label = mention.kind === "directory" ? `@${mention.title}/` : `@${mention.title}`

    if (mention.kind === "directory") {
      try {
        onProgress?.(`正在读取引用目录：${mention.title}`)
        const result = await listDirectoryEntries(path, {
          recursive: false,
          maxEntries: DIRECTORY_PREVIEW_LIMIT + 1,
          maxDepth: 1,
        })
        const children = result.entries
        const total = result.truncated ? result.total : children.length
        lines.push(
          `- \`${label}\`（文件夹，${path}，包含 ${total} 项${result.truncated ? "以上" : ""}）`,
        )

        for (const child of children.slice(0, DIRECTORY_PREVIEW_LIMIT)) {
          lines.push(`  - ${child.name}${child.is_dir ? "/" : ""} (${formatBytes(child.size)})`)
        }

        if (result.truncated || children.length > DIRECTORY_PREVIEW_LIMIT) {
          lines.push(`  - ...（此处仅列前 ${DIRECTORY_PREVIEW_LIMIT} 项）`)
        }
      } catch {
        lines.push(`- \`${label}\`（文件夹，${path}）`)
      }
      continue
    }

    try {
      onProgress?.(`正在读取引用文件信息：${mention.title}`)
      const result = await listDirectoryEntries(dirname(path), {
        recursive: false,
        maxEntries: LIST_MAX_ENTRIES,
        maxDepth: 1,
      })
      const siblings = result.entries
      const current = siblings.find((item) => !item.is_dir && normalizePath(item.path) === path)
      lines.push(
        `- \`${label}\`（文件，${path}，大小 ${formatBytes(current?.size)}，扩展名 ${getExtension(path) || "无"}）`,
      )
    } catch {
      lines.push(`- \`${label}\`（文件，${path}）`)
    }
  }

  return lines.join("\n")
}

export function createToolCallRecords(calls: ToolCallRequest[]): ToolCallRecord[] {
  return calls.map((call) => {
    const argumentsObject = safeParseToolArguments(call.function.arguments)

    return {
      id: call.id,
      name: call.function.name,
      arguments: argumentsObject,
      startedAt: Date.now(),
    }
  })
}
