import { alignUtf8ByteRange, formatBytes } from "@/lib/ai-tools/shared/common"
import { getFileName } from "@/lib/path-utils"

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export const TOOL_RESULT_PERSIST_MAX_BYTES = 24 * 1024
const OMITTED_TOOL_RESULT_MAX_BYTES = 256
const MAX_TOOL_RESULT_BYTES = 48 * 1024
const TOOL_RESULT_BUDGET_RATIO = 0.35
const APPROX_BYTES_PER_TOKEN = 3
const TOOL_RESULT_MIN_PREVIEW_EXTRA_BYTES = 1024

export interface ToolResultBudget {
  perResultBytes: number
  totalBytes: number
}

export interface ToolResultBudgetEntry {
  key: string
  toolName: string
  result?: string
  error?: string
  argumentsValue?: Record<string, unknown>
  refId?: string
}

export function resolveToolResultBudget(effectiveInputTokens: number): ToolResultBudget {
  const normalizedTokens = Number.isFinite(effectiveInputTokens)
    ? Math.max(0, Math.floor(effectiveInputTokens))
    : 0
  const totalBytes = Math.floor(
    normalizedTokens * TOOL_RESULT_BUDGET_RATIO * APPROX_BYTES_PER_TOKEN,
  )
  return {
    totalBytes,
    perResultBytes: Math.min(Math.floor(totalBytes / 4), MAX_TOOL_RESULT_BYTES),
  }
}

function encode(text: string): Uint8Array {
  return encoder.encode(text)
}

function byteLength(text: string): number {
  return encode(text).length
}

export function getToolResultByteLength(text: string): number {
  return byteLength(text)
}

function sliceByBytes(text: string, maxBytes: number): string {
  if (maxBytes <= 0) {
    return ""
  }

  const bytes = encode(text)
  if (bytes.length <= maxBytes) {
    return text
  }

  const { end } = alignUtf8ByteRange(bytes, 0, maxBytes)
  return decoder.decode(bytes.subarray(0, end))
}

export function compactToolResultForBudget(
  toolName: string,
  result: string,
  maxBytes: number,
): string {
  const originalBytes = byteLength(result)
  if (originalBytes <= maxBytes) {
    return result
  }

  const previewBudget = Math.max(0, maxBytes - 512)
  const preview = sliceByBytes(result, previewBudget)

  return JSON.stringify(
    {
      truncated: true,
      tool: toolName,
      originalBytes,
      previewBytes: byteLength(preview),
      preview,
      note: "工具结果已因历史上下文预算截断；如需完整内容，请重新调用工具读取更小片段。",
    },
    null,
    2,
  )
}

function truncateText(text: string, maxChars: number): string {
  return text.length > maxChars ? `${text.slice(0, maxChars)}...` : text
}

function summarizePath(path: string): string {
  if (!path) return ""
  return /^(?:[A-Za-z]:[\\/]|\/|\\\\)/.test(path) ? getFileName(path) : path
}

export function summarizeToolArguments(
  toolName: string,
  argumentsValue?: Record<string, unknown>,
): string {
  if (!argumentsValue) {
    return ""
  }

  const path = typeof argumentsValue.path === "string" ? argumentsValue.path : ""

  switch (toolName) {
    case "read_file": {
      const offset = typeof argumentsValue.offset === "number" ? Math.max(0, Math.trunc(argumentsValue.offset)) : 0
      const limit = typeof argumentsValue.limit === "number" ? Math.max(0, Math.trunc(argumentsValue.limit)) : undefined
      const startPage = typeof argumentsValue.start_page === "number"
        ? Math.max(1, Math.trunc(argumentsValue.start_page))
        : undefined
      const endPage = typeof argumentsValue.end_page === "number"
        ? Math.max(1, Math.trunc(argumentsValue.end_page))
        : undefined
      const label = summarizePath(path)
      if (startPage !== undefined || endPage !== undefined) {
        const firstPage = startPage ?? endPage
        const lastPage = endPage ?? startPage
        const pageRange = firstPage === lastPage
          ? `第 ${firstPage} 页`
          : `第 ${firstPage}-${lastPage} 页`
        const textLimit = typeof limit === "number" ? ` · 文本上限 ${formatBytes(limit)}` : ""
        return `${label} · ${pageRange}${textLimit}`
      }
      const rangeEnd = typeof limit === "number" ? String(offset + limit) : "default"
      return `${label} · 字节 ${offset}-${rangeEnd}`
    }
    case "list_directory":
      return path
    case "search_in_directory": {
      const query = typeof argumentsValue.query === "string"
        ? truncateText(argumentsValue.query, 40)
        : ""
      return `${path}:${query}`
    }
    default:
      return truncateText(JSON.stringify(argumentsValue), 80)
  }
}

function escapeAttribute(value: string): string {
  return value.replace(/["<>&]/g, (char) => {
    switch (char) {
      case "\"":
        return "'"
      case "<":
        return "("
      case ">":
        return ")"
      case "&":
        return "+"
      default:
        return char
    }
  })
}

function ensureMaxBytes(text: string, maxBytes: number): string {
  if (byteLength(text) <= maxBytes) {
    return text
  }

  const suffix = "...\">"
  const budget = Math.max(0, maxBytes - byteLength(suffix))
  return `${sliceByBytes(text, budget)}${suffix}`
}

export function createOmittedToolResultForBudget(
  toolName: string,
  _result: string,
  argumentsValue?: Record<string, unknown>,
  refId?: string,
): string {
  const refAttr = refId ? ` ref="${escapeAttribute(refId)}"` : ""
  const hint = refId
    ? `call read_by_ref with ref='${refId}' to retrieve, or call ${toolName} again with same arguments`
    : "call this tool again with the same arguments to re-read"
  const placeholder = `<omitted_tool_result${refAttr} tool="${escapeAttribute(toolName)}" args_summary="${escapeAttribute(summarizeToolArguments(toolName, argumentsValue))}" reason="history_budget" hint="${escapeAttribute(hint)}">`
  return ensureMaxBytes(placeholder, OMITTED_TOOL_RESULT_MAX_BYTES)
}

export function budgetToolResultsForLlm(
  entries: readonly ToolResultBudgetEntry[],
  effectiveInputTokens: number,
): Map<string, string> {
  const { perResultBytes, totalBytes } = resolveToolResultBudget(effectiveInputTokens)
  const prepared = entries.map((entry) => {
    const baselineContent = entry.error
      ? JSON.stringify({ error: entry.error })
      : createOmittedToolResultForBudget(
          entry.toolName,
          entry.result ?? "",
          entry.argumentsValue,
          entry.refId,
        )
    return {
      ...entry,
      baselineContent,
      baselineBytes: entry.error ? byteLength(baselineContent) : 0,
    }
  })
  const contentByKey = new Map<string, string>()
  for (const entry of prepared) {
    contentByKey.set(entry.key, entry.baselineContent)
  }

  const baselineBytes = prepared.reduce((total, entry) => total + entry.baselineBytes, 0)
  let extraBudget = Math.max(0, totalBytes - baselineBytes)
  for (const entry of [...prepared].reverse()) {
    if (typeof entry.result !== "string") continue
    const originalBytes = byteLength(entry.result)
    if (originalBytes > perResultBytes && extraBudget < TOOL_RESULT_MIN_PREVIEW_EXTRA_BYTES) {
      continue
    }

    const maxBytesForEntry = Math.min(perResultBytes, entry.baselineBytes + extraBudget)
    const candidate = compactToolResultForBudget(entry.toolName, entry.result, maxBytesForEntry)
    const candidateBytes = byteLength(candidate)
    const budgetDelta = candidateBytes - entry.baselineBytes
    if (budgetDelta <= extraBudget) {
      contentByKey.set(entry.key, candidate)
      extraBudget -= budgetDelta
    }
  }

  return contentByKey
}
