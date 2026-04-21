import type { SaveTarget } from "@/lib/save-target"

const INVALID_FILENAME_CHARS = /[\\/:*?"<>|]/g
const EXTRA_NOISY_CHARS = /[`'""“”‘’#$%^&+=\[\]{}~]/g
const LEADING_LIST_MARKER = /^\s*\d+\.\s*/
const COMMON_FILE_EXTENSION = /\.(md|markdown|txt|pdf|doc|docx|xls|xlsx|csv)(?=\s|$)/gi

function normalizeMentionSyntax(input: string): string {
  return input
    .replace(/`@([^`]+)`/g, "$1")
    .replace(/(^|\s)@([^@\s][^`]*?)(?=\s|$)/g, (_, prefix: string, mention: string) => `${prefix}${mention}`)
}

function normalizeFilenameHint(input: string): string {
  return normalizeMentionSyntax(input)
    .replace(COMMON_FILE_EXTENSION, "")
    .replace(EXTRA_NOISY_CHARS, " ")
    .replace(LEADING_LIST_MARKER, "")
    .replace(/\s+/g, " ")
    .trim()
}

export function sanitizeFilename(input: string): string {
  return normalizeFilenameHint(input)
    .replace(INVALID_FILENAME_CHARS, "-")
    .replace(/[. ]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

function alignHintWithTarget(input: string, target?: SaveTarget): string {
  if (!target) {
    return input
  }

  const counterpart = target === "drafts" ? "notes" : "drafts"
  return input.replace(new RegExp(`\\b${counterpart}\\b`, "gi"), target)
}

export function generateDefaultFilename(
  content: string,
  conversationTitle?: string,
  target?: SaveTarget,
): string {
  const date = new Date().toISOString().slice(0, 10)
  const normalizedContent = content.replace(/\s+/g, " ").trim()
  const hintSource = alignHintWithTarget(
    conversationTitle?.trim() || normalizedContent.slice(0, 40) || "未命名",
    target,
  )
  const hint = sanitizeFilename(hintSource).slice(0, 40) || "未命名"
  return `${date}-${hint}`
}
