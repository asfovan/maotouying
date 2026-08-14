export function formatHistoryDate(
  value: string | number | Date,
  options: { compact?: boolean } = {},
): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) {
    return typeof value === "string" ? value.replace("T", " ").slice(0, 16) : "-"
  }

  if (!options.compact) {
    return date.toLocaleString("zh-CN")
  }

  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
}
