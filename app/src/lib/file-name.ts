const INVALID_FILENAME_CHARS = /[\\/:*?"<>|]/g

export function sanitizeFilename(input: string): string {
  return input
    .replace(INVALID_FILENAME_CHARS, "-")
    .replace(/\s+/g, " ")
    .replace(/\.+$/g, "")
    .trim()
}

export function generateDefaultFilename(content: string, conversationTitle?: string): string {
  const date = new Date().toISOString().slice(0, 10)
  const normalizedContent = content.replace(/\s+/g, " ").trim()
  const hintSource = conversationTitle?.trim() || normalizedContent.slice(0, 20) || "未命名"
  const hint = sanitizeFilename(hintSource).slice(0, 40) || "未命名"
  return `${date}-${hint}`
}
