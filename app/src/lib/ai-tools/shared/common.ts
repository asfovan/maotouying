import { CANCELLED_MESSAGE, createAppError } from "@/lib/app-error"

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

function isUtf8ContinuationByte(byte: number): boolean {
  return (byte & 0xc0) === 0x80
}

export function alignUtf8ByteRange(
  bytes: Uint8Array,
  offset: number,
  limit: number,
): { start: number; end: number } {
  let start = Math.min(Math.max(Math.trunc(offset), 0), bytes.length)
  while (start < bytes.length && isUtf8ContinuationByte(bytes[start])) {
    start += 1
  }

  let end = Math.min(start + Math.max(Math.trunc(limit), 0), bytes.length)
  while (end > start && end < bytes.length && isUtf8ContinuationByte(bytes[end])) {
    end -= 1
  }

  return { start, end }
}

export function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback
  }

  return Math.min(Math.max(Math.trunc(value), min), max)
}

export function sliceTextByBytes(content: string, offset: number, limit: number): {
  text: string
  totalBytes: number
  nextOffset: number
} {
  const bytes = textEncoder.encode(content)
  const { start, end } = alignUtf8ByteRange(bytes, offset, limit)

  return {
    text: textDecoder.decode(bytes.slice(start, end)),
    totalBytes: bytes.length,
    nextOffset: end,
  }
}

export function formatBytes(size?: number): string {
  if (typeof size !== "number" || !Number.isFinite(size)) {
    return "大小未知"
  }

  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

export function formatMegabytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function formatDownloadSize(downloaded: number, total: number): string {
  const downloadedLabel = formatMegabytes(downloaded)
  return total > 0
    ? `${downloadedLabel} / ${formatMegabytes(total)}`
    : `${downloadedLabel} / 未知大小`
}

export function parseToolArguments(argumentsText: string): Record<string, unknown> {
  if (!argumentsText.trim()) {
    return {}
  }

  const parsed = JSON.parse(argumentsText) as unknown
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("工具参数必须是 JSON 对象")
  }
  return parsed as Record<string, unknown>
}

export function safeParseToolArguments(argumentsText: string): Record<string, unknown> {
  try {
    return parseToolArguments(argumentsText)
  } catch {
    return { _raw: argumentsText }
  }
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAppError("ABORTED", CANCELLED_MESSAGE)
  }
}

export function getRequiredString(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`工具参数缺失或无效：${key}`)
  }
  return value
}

export function getOptionalNumber(args: Record<string, unknown>, key: string): number | undefined {
  const value = args[key]
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}
