const encoder = new TextEncoder()
const decoder = new TextDecoder()

export const TOOL_RESULT_LLM_HISTORY_MAX_BYTES = 12 * 1024
export const TOOL_RESULT_PERSIST_MAX_BYTES = 24 * 1024

function encode(text: string): Uint8Array {
  return encoder.encode(text)
}

function byteLength(text: string): number {
  return encode(text).length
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
