export function formatWorkingElapsed(totalSeconds: number): string {
  const normalizedSeconds = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(normalizedSeconds / 3600)
  const minutes = Math.floor((normalizedSeconds % 3600) / 60)
  const seconds = normalizedSeconds % 60

  if (hours > 0) {
    return `${hours}h${minutes.toString().padStart(2, "0")}m${seconds
      .toString()
      .padStart(2, "0")}s`
  }

  if (minutes > 0) {
    return `${minutes}m${seconds.toString().padStart(2, "0")}s`
  }

  return `${seconds}s`
}
