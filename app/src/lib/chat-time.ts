function padDatePart(value: number): string {
  return String(value).padStart(2, "0")
}

export function formatChatRoundDate(timestamp: number): string {
  const date = new Date(timestamp)
  return `${padDatePart(date.getMonth() + 1)}-${padDatePart(date.getDate())}`
}

export function formatChatCalendarDateKey(timestamp: number): string {
  const date = new Date(timestamp)
  return `${date.getFullYear()}-${padDatePart(date.getMonth() + 1)}-${padDatePart(date.getDate())}`
}

export function getChatDateMarkerVisibility(
  messages: Array<{ id: string; role: string; timestamp: number }>,
): boolean[] {
  const seenDateKeys = new Set<string>()

  return messages.map((message) => {
    if (message.role !== "user") return false

    const dateKey = formatChatCalendarDateKey(message.timestamp)
    if (seenDateKeys.has(dateKey)) return false

    seenDateKeys.add(dateKey)
    return true
  })
}

export function formatChatMessageTime(timestamp: number): string {
  const date = new Date(timestamp)
  return `${padDatePart(date.getHours())}:${padDatePart(date.getMinutes())}`
}

export function formatChatMessageFullTime(timestamp: number): string {
  const date = new Date(timestamp)
  return [
    formatChatCalendarDateKey(timestamp),
    `${padDatePart(date.getHours())}:${padDatePart(date.getMinutes())}:${padDatePart(date.getSeconds())}`,
  ].join(" ")
}
