import { getFileName } from "@/lib/path-utils"

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

export function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback
  }

  return Math.min(Math.max(Math.trunc(value), min), max)
}

export function getExtension(path: string): string {
  const name = getFileName(path)
  const dotIndex = name.lastIndexOf(".")
  return dotIndex >= 0 ? name.slice(dotIndex).toLowerCase() : ""
}

export function sliceTextByBytes(content: string, offset: number, limit: number): {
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

export function formatBytes(size?: number): string {
  if (typeof size !== "number" || !Number.isFinite(size)) {
    return "大小未知"
  }

  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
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
    throw new Error("aborted")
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
