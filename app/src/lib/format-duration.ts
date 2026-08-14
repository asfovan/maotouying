export interface FormatDurationOptions {
  style?: "human" | "compact"
  emptyValue?: string
  showMilliseconds?: boolean
}

export function formatDuration(
  value: unknown,
  options: FormatDurationOptions = {},
): string {
  const milliseconds = typeof value === "number" && Number.isFinite(value) ? value : 0
  if (milliseconds <= 0 && options.emptyValue !== undefined) return options.emptyValue
  const safeMilliseconds = Math.max(0, milliseconds)

  if (options.style === "compact") {
    if (safeMilliseconds < 1000) return `${Math.round(safeMilliseconds)}ms`
    return `${(safeMilliseconds / 1000).toFixed(1)}s`
  }

  if (options.showMilliseconds && safeMilliseconds < 1000) {
    return `${Math.round(safeMilliseconds)} 毫秒`
  }
  const seconds = safeMilliseconds / 1000
  if (options.showMilliseconds && seconds < 60) {
    return `${seconds.toFixed(seconds < 10 ? 1 : 0)} 秒`
  }
  const totalSeconds = Math.round(seconds)
  if (totalSeconds < 60) return `${totalSeconds} 秒`
  return `${Math.floor(totalSeconds / 60)} 分 ${totalSeconds % 60} 秒`
}
