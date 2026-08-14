import { toAppError } from "@/lib/app-error"

export interface EvidenceOcrFailure {
  fileName: string
  message: string
}

function collapseWhitespace(value: string) {
  return value.replace(/\s+/g, " ").trim()
}

function truncateMessage(value: string, maxLength = 48) {
  const normalized = collapseWhitespace(value)
  if (normalized.length <= maxLength) {
    return normalized
  }

  return `${normalized.slice(0, maxLength)}...`
}

export function buildEvidenceOcrFailureMessage({
  attemptedCount,
  succeededCount,
  failures,
}: {
  attemptedCount: number
  succeededCount: number
  failures: EvidenceOcrFailure[]
}) {
  const [firstFailure] = failures
  if (!firstFailure) {
    return "OCR 处理中出现异常，请重试。"
  }

  const progressPrefix =
    succeededCount > 0
      ? `OCR 已处理 ${succeededCount}/${attemptedCount} 个文件，`
      : "OCR 本次未完成，"
  const failedFilesLabel =
    failures.length > 1
      ? `${firstFailure.fileName} 等 ${failures.length} 个文件处理失败。`
      : `${firstFailure.fileName} 处理失败。`
  const firstError = truncateMessage(firstFailure.message)

  return `${progressPrefix}${failedFilesLabel}首个错误：${firstError}。可直接重试；若连续失败，再检查 OCR 设置和网络。`
}

export function isLikelySettingsErrorMessage(message: string | null | undefined) {
  if (message && ["MISSING_CONFIG", "MISSING_API_KEY"].includes(
    /^([A-Z][A-Z0-9_]+)\s*[:：]/.exec(message)?.[1] ?? "",
  )) {
    return true
  }
  if (message && toAppError(message).code === "MISSING_CONFIG") {
    return true
  }
  const normalized = collapseWhitespace(message ?? "").toLowerCase()
  if (!normalized) {
    return false
  }

  return [
    "请先在设置中",
    "llm 设置",
    "api key",
    "http 401",
    "http 403",
    "unauthorized",
    "invalid api key",
    "invalid_api_key",
  ].some((token) => normalized.includes(token))
}
