const encoder = new TextEncoder()
const decoder = new TextDecoder()

export const TOOL_RESULT_LLM_HISTORY_MAX_BYTES = 12 * 1024
export const TOOL_RESULT_LLM_HISTORY_TOTAL_MAX_BYTES = 32 * 1024
export const TOOL_RESULT_PERSIST_MAX_BYTES = 24 * 1024
const OMITTED_TOOL_RESULT_MAX_BYTES = 256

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

  return decoder.decode(bytes.slice(0, maxBytes))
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

function summarizeToolArguments(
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
      const rangeEnd = typeof limit === "number" ? String(offset + limit) : "default"
      return `${path}:${offset}-${rangeEnd}`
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
