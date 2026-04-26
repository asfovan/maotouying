import {
  canonicalizePath,
  listDirectory,
  preprocessFile,
  readFile,
  searchInDirectory,
  type SearchDirectoryResult,
} from "@/commands/fs"
import { getLlmConfigForOcr } from "@/hooks/use-llm-config-for-ocr"
import { ensureSharedOcrText, isOcrConflictErrorMessage, readGlobalOcrCache } from "@/lib/ocr-cache"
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
const DOCUMENT_MARKDOWN_EXTENSIONS = new Set(["pdf", "docx", "jpg", "jpeg", "png"])
const PREPROCESS_EXTENSIONS = new Set(["xlsx", "doc"])
const FILE_PATH_WITH_EXTENSION = /^(.*?\.[A-Za-z0-9]{1,8})(?:[\s\u3000].*)?$/

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "read_file",
      description: "读取案件目录内某个文件的文本内容。PDF / DOCX / JPG / PNG / XLSX 会按能力自动提取正文。大文件可通过 offset + limit 分段读取。",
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

async function findCasePathFallback(
  normalizedInputPath: string,
  casePath: string,
): Promise<string | null> {
  if (!normalizedInputPath || isAbsolutePath(normalizedInputPath)) {
    return null
  }

  try {
    const normalizedCasePath = normalizePath(casePath).replace(/\/+$/, "")
    const cleaned = normalizedInputPath.replace(/^\/+/, "")
    const tree = await listDirectory(casePath)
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
  } catch {
    return null
  }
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
    const fallbackPath = await findCasePathFallback(normalizedInputPath, casePath)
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

async function executeReadFile(args: ReadFileArgs, casePath: string): Promise<string> {
  const path = await assertWithinCase(args.path, casePath)
  const offset = clampInteger(args.offset, 0, 0, Number.MAX_SAFE_INTEGER)
  const limit = clampInteger(args.limit, READ_FILE_DEFAULT_LIMIT, 1, READ_FILE_MAX_LIMIT)
  const ext = getExtension(path).slice(1)
  const content = DOCUMENT_MARKDOWN_EXTENSIONS.has(ext)
    ? await readDocumentContent(path, ext, casePath)
    : PREPROCESS_EXTENSIONS.has(ext)
      ? await preprocessFile(path)
      : await readFile(path)
  const sliced = sliceTextByBytes(content, offset, limit)

  if (sliced.nextOffset < sliced.totalBytes) {
    return `${sliced.text}\n\n[已读取 ${sliced.nextOffset}/${sliced.totalBytes} 字节，可通过 offset=${sliced.nextOffset} 继续读取]`
  }

  return sliced.text
}

async function readDocumentContent(path: string, ext: string, casePath: string): Promise<string> {
  const fileName = getFileName(path)
  const { setOcrCachingFile, setStreamingStatusText } = useChatStore.getState()
  const cached = await readGlobalOcrCache(casePath, path)
  if (cached) {
    setStreamingStatusText(`已命中 OCR 缓存：${fileName}`)
    return cached
  }

  setOcrCachingFile(fileName)

  try {
    const result = await ensureSharedOcrText({
      casePath,
      absoluteFilePath: path,
      ocrConfig: getLlmConfigForOcr(),
      owner: "assistant",
      bumpDataVersion: true,
    })
    return result.text
  } catch (error) {
    if (isOcrConflictErrorMessage(error instanceof Error ? error.message : String(error))) {
      throw error
    }

    if (ext === "pdf" || ext === "docx") {
      return preprocessFile(path)
    }
    throw error
  } finally {
    setOcrCachingFile(null)
  }
}

async function executeListDirectory(args: ListDirectoryArgs, casePath: string): Promise<string> {
  const path = await assertWithinCase(args.path, casePath)
  const recursive = args.recursive === true
  const maxEntries = clampInteger(args.max_entries, LIST_DEFAULT_MAX_ENTRIES, 1, LIST_MAX_ENTRIES)
  const nodes = await listDirectory(path)
  const entries = flattenDirectoryTree(nodes, casePath, recursive)
  const truncated = entries.length > maxEntries

  return JSON.stringify(
    {
      entries: entries.slice(0, maxEntries),
      truncated,
      total: entries.length,
    },
    null,
    2,
  )
}

async function executeSearchDirectory(args: SearchDirectoryArgs, casePath: string): Promise<string> {
  const path = await assertWithinCase(args.path, casePath)
  const maxResults = clampInteger(
    args.max_results,
    SEARCH_DEFAULT_MAX_RESULTS,
    1,
    SEARCH_MAX_RESULTS,
  )
  const result = await searchInDirectory(
    path,
    args.query,
    args.case_sensitive === true,
    maxResults,
    casePath,
  )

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
): Promise<string> {
  const name = "function" in call ? call.function.name : call.name
  const args = "function" in call ? parseToolArguments(call.function.arguments) : call.arguments

  switch (name) {
    case "read_file":
      return executeReadFile(args as ReadFileArgs, casePath)
    case "list_directory":
      return executeListDirectory(args as ListDirectoryArgs, casePath)
    case "search_in_directory":
      return executeSearchDirectory(args as SearchDirectoryArgs, casePath)
    default:
      throw new Error(`未知工具：${name}`)
  }
}

export async function buildMentionContext(
  mentions: MessageReference[],
  casePath: string,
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
        const children = await listDirectory(path)
        lines.push(
          `- \`${label}\`（文件夹，${path}，包含 ${children.length} 项）`,
        )

        for (const child of children.slice(0, DIRECTORY_PREVIEW_LIMIT)) {
          lines.push(`  - ${child.name}${child.is_dir ? "/" : ""} (${formatBytes(child.size)})`)
        }

        if (children.length > DIRECTORY_PREVIEW_LIMIT) {
          lines.push(`  - ...（共 ${children.length} 项，此处仅列前 ${DIRECTORY_PREVIEW_LIMIT}）`)
        }
      } catch {
        lines.push(`- \`${label}\`（文件夹，${path}）`)
      }
      continue
    }

    try {
      const siblings = await listDirectory(dirname(path))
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
