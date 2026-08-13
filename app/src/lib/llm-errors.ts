const NO_ACCOUNTS_PATTERN = /HTTP\s*503[\s\S]*no\s*available\s*accounts/i
const KEY_ROTATED_REMOTE_PATTERN = /API Key 已在其他设备更新/
const STREAM_INTERRUPTED_PATTERN =
  /(UPSTREAM_FAILURE|Failed to read streaming response|Failed to send request|timed out|connection.*(closed|reset)|network error|error sending request|request.*aborted|流式响应传输中断|流式响应读取超时|流式响应空闲超时|无法连接到 LLM 服务|请求超时)/i
const LLM_UNAUTHORIZED_PATTERN = /^HTTP\s+(401|403)\b/i
const LLM_UPSTREAM_PATTERN = /^HTTP\s+5\d\d\b/i
const INSUFFICIENT_BALANCE_PATTERN = /INSUFFICIENT_BALANCE/i
const MEMBERSHIP_REQUIRED_PATTERN = /^MEMBERSHIP_REQUIRED\s*[:：]\s*/i
const MAX_UPSTREAM_DETAIL_LENGTH = 600

type UnknownRecord = Record<string, unknown>

function asRecord(value: unknown): UnknownRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as UnknownRecord
    : null
}

function scalarText(value: unknown): string | null {
  if (typeof value === "string") {
    return value.trim() || null
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value)
  }
  return null
}

function firstScalar(...values: unknown[]): string | null {
  for (const value of values) {
    const text = scalarText(value)
    if (text) return text
  }
  return null
}

function sanitizeUpstreamText(value: string): string {
  const normalized = value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/(bearer\s+)[^\s,;"']+/gi, "$1[已隐藏]")
    .replace(/([?&](?:api[_-]?key|access[_-]?token|token|client[_-]?secret)=)[^&\s]+/gi, "$1[已隐藏]")
    .replace(/((?:api[_-]?key|access[_-]?token|client[_-]?secret|authorization)\s*[=:]\s*)["']?[^"',\s&}]+/gi, "$1[已隐藏]")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[已隐藏]")
    .replace(/\s+/g, " ")
    .trim()

  if (normalized.length <= MAX_UPSTREAM_DETAIL_LENGTH) {
    return normalized
  }
  return `${normalized.slice(0, MAX_UPSTREAM_DETAIL_LENGTH)}…`
}

function summarizeJsonError(rawBody: string): string | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return null
  }

  if (typeof parsed === "string") {
    return sanitizeUpstreamText(parsed)
  }

  const payload = asRecord(parsed)
  if (!payload) {
    return sanitizeUpstreamText(JSON.stringify(parsed))
  }

  const nestedError = asRecord(payload.error)
  const message = firstScalar(
    nestedError?.message,
    payload.message,
    payload.detail,
    payload.msg,
    payload.error_description,
    typeof payload.error === "string" ? payload.error : null,
  )
  const type = firstScalar(nestedError?.type, payload.type)
  const code = firstScalar(nestedError?.code, payload.code)
  const requestId = firstScalar(
    payload.request_id,
    payload.requestId,
    nestedError?.request_id,
    nestedError?.requestId,
  )
  const details = [
    message,
    type ? `type=${type}` : null,
    code ? `code=${code}` : null,
    requestId ? `request_id=${requestId}` : null,
  ].filter((value): value is string => Boolean(value))

  return sanitizeUpstreamText(
    details.length > 0 ? details.join(" · ") : JSON.stringify(parsed),
  )
}

function upstreamHttpErrorSummary(raw: string): string {
  const statusMatch = raw.match(/^HTTP\s+(\d{3})\b/i)
  if (!statusMatch) {
    return sanitizeUpstreamText(raw)
  }

  const status = statusMatch[1]
  const remainder = raw.slice(statusMatch[0].length).replace(/^\s*:\s*/, "").trim()
  const separatorMatch = remainder.match(/\s+[—–]\s+/)
  const separatorIndex = separatorMatch?.index ?? -1
  const statusText = separatorIndex >= 0 ? remainder.slice(0, separatorIndex).trim() : ""
  const body = separatorIndex >= 0
    ? remainder.slice(separatorIndex + (separatorMatch?.[0].length ?? 0)).trim()
    : remainder
  const detail = summarizeJsonError(body)
    ?? sanitizeUpstreamText(body || statusText)

  return detail ? `HTTP ${status} · ${detail}` : `HTTP ${status}`
}

export function friendlyChatErrorMessage(raw: string): string {
  const normalizedRaw = raw.replace(/^UPSTREAM_FAILURE\s*[:：]\s*/i, "")
  if (MEMBERSHIP_REQUIRED_PATTERN.test(normalizedRaw)) {
    return normalizedRaw.replace(MEMBERSHIP_REQUIRED_PATTERN, "")
  }
  if (INSUFFICIENT_BALANCE_PATTERN.test(normalizedRaw)) {
    return "榛果API 可用余额不足，请先充值"
  }
  if (KEY_ROTATED_REMOTE_PATTERN.test(normalizedRaw)) {
    return "API Key 已在其他设备更新,已自动同步,请重新发送"
  }
  if (NO_ACCOUNTS_PATTERN.test(normalizedRaw)) {
    return "当前模型已达负载上限，请稍后重试或联系客服。"
  }
  if (STREAM_INTERRUPTED_PATTERN.test(normalizedRaw)) {
    return "LLM 连接中断,请重试"
  }
  if (LLM_UNAUTHORIZED_PATTERN.test(normalizedRaw)) {
    return "LLM 鉴权失败,请重新登录或同步 API Key 后重试"
  }
  if (LLM_UPSTREAM_PATTERN.test(normalizedRaw)) {
    return `LLM 服务暂时不可用,请稍后重试（上游返回：${upstreamHttpErrorSummary(normalizedRaw)}）`
  }
  return normalizedRaw
}

export function isRemoteKeyRotatedMessage(message: string): boolean {
  return KEY_ROTATED_REMOTE_PATTERN.test(message)
}
