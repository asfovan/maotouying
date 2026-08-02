import { toInteger } from "chinese-numbers-to-arabic"
import { isSafeExternalUrl } from "@/lib/open-external-url"

export const PKULAW_VERIFICATION_LANGUAGE = "pkulaw-verification"
export const PKULAW_VERIFICATION_VERSION = 1

export type PkulawVerificationStatus =
  | "consistent"
  | "different"
  | "citation-only"
  | "not-found"
  | "evaluation-failed"

export interface PkulawVerificationRecord {
  version: 1
  status: PkulawVerificationStatus
  title: string
  articleNumber: string
  claimedText?: string
  originalText?: string
  sourceUrl?: string
  reason: string
}

export interface PkulawVerificationMarkdownSegment {
  type: "markdown" | "verification"
  content?: string
  verification?: PkulawVerificationRecord
}

const VERIFICATION_STATUSES = new Set<PkulawVerificationStatus>([
  "consistent",
  "different",
  "citation-only",
  "not-found",
  "evaluation-failed",
])

const VERIFICATION_FENCE_PATTERN =
  /```pkulaw-verification[^\n]*\n([\s\S]*?)\n```/g

function readRequiredString(record: Record<string, unknown>, key: string) {
  const value = record[key]
  return typeof value === "string" && value.trim() ? value.trim() : null
}

function readOptionalString(record: Record<string, unknown>, key: string) {
  const value = record[key]
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

export function parsePkulawVerification(value: unknown): PkulawVerificationRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const title = readRequiredString(record, "title")
  const articleNumber = readRequiredString(record, "articleNumber")
  const reason = readRequiredString(record, "reason")
  const status = record.status
  if (
    record.version !== PKULAW_VERIFICATION_VERSION
    || typeof status !== "string"
    || !VERIFICATION_STATUSES.has(status as PkulawVerificationStatus)
    || !title
    || !articleNumber
    || !reason
  ) return null

  const sourceUrl = readOptionalString(record, "sourceUrl")
  return {
    version: PKULAW_VERIFICATION_VERSION,
    status: status as PkulawVerificationStatus,
    title,
    articleNumber,
    claimedText: readOptionalString(record, "claimedText"),
    originalText: readOptionalString(record, "originalText"),
    sourceUrl: sourceUrl && isSafeExternalUrl(sourceUrl) ? sourceUrl : undefined,
    reason,
  }
}

export function parsePkulawVerificationJson(value: string) {
  try {
    return parsePkulawVerification(JSON.parse(value.trim()))
  } catch {
    return null
  }
}

export function serializePkulawVerification(record: PkulawVerificationRecord) {
  return [
    `\`\`\`${PKULAW_VERIFICATION_LANGUAGE}`,
    JSON.stringify(record),
    "```",
  ].join("\n")
}

export function splitPkulawVerificationMarkdown(
  markdown: string,
): PkulawVerificationMarkdownSegment[] {
  const segments: PkulawVerificationMarkdownSegment[] = []
  let markdownStart = 0
  for (const match of markdown.matchAll(VERIFICATION_FENCE_PATTERN)) {
    const start = match.index ?? 0
    const verification = parsePkulawVerificationJson(match[1] ?? "")
    if (!verification) continue
    if (start > markdownStart) {
      segments.push({ type: "markdown", content: markdown.slice(markdownStart, start) })
    }
    segments.push({ type: "verification", verification })
    markdownStart = start + match[0].length
  }
  if (markdownStart < markdown.length || segments.length === 0) {
    segments.push({ type: "markdown", content: markdown.slice(markdownStart) })
  }
  return segments
}

function normalizeFullWidthDigits(value: string) {
  return value.replace(/[０-９]/g, (digit) =>
    String.fromCharCode(digit.charCodeAt(0) - 0xfee0))
}

export function articleNumberToInteger(value: string): number | null {
  const normalized = normalizeFullWidthDigits(value.trim())
  const betweenArticleMarkers = /第\s*([零〇一二两三四五六七八九十百千万亿\d]+)\s*条/.exec(normalized)?.[1]
  const candidate = betweenArticleMarkers
    ?? /^\s*([零〇一二两三四五六七八九十百千万亿\d]+)\s*$/.exec(normalized)?.[1]
  if (!candidate) return null
  if (/^\d+$/.test(candidate)) {
    const parsed = Number.parseInt(candidate, 10)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
  }
  const parsed = toInteger(candidate)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

export function articleNumberToTiaoNumber(value: string): number | null {
  const normalized = normalizeFullWidthDigits(value.trim())
  if (/^\d+(?:\.\d+)?$/.test(normalized)) {
    const parsed = Number(normalized)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
  }
  const base = articleNumberToInteger(normalized)
  if (base === null) return null
  const suffixText = /条\s*之\s*([零〇一二两三四五六七八九十\d]+)/.exec(normalized)?.[1]
  if (!suffixText) return base
  const suffix = /^\d+$/.test(suffixText) ? Number(suffixText) : toInteger(suffixText)
  // The upstream numeric schema encodes 条之一 as .1. JSON numbers cannot
  // distinguish .10 from .1, so only the unambiguous one-digit suffix is safe.
  if (!Number.isInteger(suffix) || suffix < 1 || suffix > 9) return null
  return base + suffix / 10
}

export function articleNumbersMatch(left: string, right: string) {
  const leftNumber = articleNumberToInteger(left)
  const rightNumber = articleNumberToInteger(right)
  if (leftNumber !== null && rightNumber !== null) return leftNumber === rightNumber
  return left.replace(/\s+/g, "") === right.replace(/\s+/g, "")
}

export function normalizeLawTitle(value: string) {
  return value
    .replace(/[《》〈〉「」『』“”‘’\s·，。、《》()（）\-—]/g, "")
    .toLowerCase()
}

export function lawTitlesMatch(left: string, right: string) {
  const normalizedLeft = normalizeLawTitle(left)
  const normalizedRight = normalizeLawTitle(right)
  if (!normalizedLeft || !normalizedRight) return false
  if (normalizedLeft === normalizedRight) return true
  const shorter = normalizedLeft.length <= normalizedRight.length
    ? normalizedLeft
    : normalizedRight
  const longer = shorter === normalizedLeft ? normalizedRight : normalizedLeft
  return shorter.length >= 3 && longer.endsWith(shorter)
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

function verificationStatusLabel(status: PkulawVerificationStatus) {
  switch (status) {
    case "consistent": return "语义一致"
    case "different": return "存在差异"
    case "citation-only": return "仅识别到引用"
    case "not-found": return "未匹配到权威法条"
    case "evaluation-failed": return "语义判定未完成"
  }
}

function renderVerificationStaticHtml(record: PkulawVerificationRecord) {
  const color = record.status === "consistent"
    ? "#15803d"
    : record.status === "different" || record.status === "not-found"
      ? "#b91c1c"
      : "#a16207"
  const title = `${escapeHtml(record.title)} ${escapeHtml(record.articleNumber)}`
  const linkedTitle = record.sourceUrl
    ? `<a href="${escapeHtml(record.sourceUrl)}">${title}</a>`
    : title
  const claimed = record.claimedText
    ? `<p><strong>文档表述：</strong>${escapeHtml(record.claimedText)}</p>`
    : ""
  const original = record.originalText
    ? `<p><strong>权威原文：</strong>${escapeHtml(record.originalText)}</p>`
    : ""
  return [
    `<aside data-pkulaw-verification="${record.status}" style="margin:8pt 0;padding:8pt 10pt;border:1.5px dashed ${color};border-radius:6px;page-break-inside:avoid;">`,
    `<p><strong>${escapeHtml(verificationStatusLabel(record.status))}</strong> · ${linkedTitle}</p>`,
    claimed,
    `<p><strong>对比说明：</strong>${escapeHtml(record.reason)}</p>`,
    original,
    "</aside>",
  ].join("")
}

export function expandPkulawVerificationForStaticHtml(markdown: string) {
  return splitPkulawVerificationMarkdown(markdown)
    .map((segment) => segment.type === "verification"
      ? renderVerificationStaticHtml(segment.verification!)
      : segment.content ?? "")
    .join("")
}
