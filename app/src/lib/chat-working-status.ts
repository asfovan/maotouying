export function formatWorkingElapsed(totalSeconds: number): string {
  const normalizedSeconds = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(normalizedSeconds / 3600)
  const minutes = Math.floor((normalizedSeconds % 3600) / 60)
  const seconds = normalizedSeconds % 60

  if (hours > 0) {
    return `${hours} 小时 ${minutes} 分`
  }

  if (minutes > 0) {
    return `${minutes} 分 ${seconds} 秒`
  }

  return `${seconds} 秒`
}

export function limitStreamingStatusLines(
  statuses: readonly string[],
  maxVisible = 4,
): string[] {
  const normalized = statuses.map((status) => status.trim()).filter(Boolean)
  const limit = Math.max(1, Math.floor(maxVisible))
  if (normalized.length <= limit) return normalized
  return [...normalized.slice(0, limit), `等 ${normalized.length - limit} 项`]
}
