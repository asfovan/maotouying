import { parseMarkdownTables } from "@/lib/markdown-table-parser"
import type { TimelineEvent } from "@/types/timeline"
import { normalizePath } from "@/lib/path-utils"

export interface TimelineParseResult {
  events: Partial<TimelineEvent>[]
  warnings: string[]
}

const TIMELINE_HEADER_ALIASES: Record<string, string[]> = {
  date: ["日期", "时间"],
  event: ["事件", "事实"],
  parties: ["涉事当事人", "当事人"],
  refs: ["关联材料", "涉及材料", "关联文件"],
}

function normalizeHeader(value: string): string {
  return value.replace(/[：:\s/]/g, "").trim()
}

function findHeaderIndex(headers: string[], aliases: string[]): number {
  const normalizedAliases = aliases.map(normalizeHeader)
  return headers.findIndex((header) => normalizedAliases.includes(normalizeHeader(header)))
}

function splitPartyValues(value: string): string[] {
  return value
    .split(/[\n、,，；;]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function splitRefValues(value: string): string[] {
  return value
    .split(/[\n,，；;]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function parseDateValue(rawValue: string): {
  date: string
  dateConfidence: "exact" | "approx" | "unknown"
  note?: string
} {
  const cleaned = rawValue.trim().replace(/^(约|大约|前后|左右)/, "").replace(/(前后|左右)$/, "")
  if (!cleaned) {
    return {
      date: "",
      dateConfidence: "unknown",
    }
  }

  let match = cleaned.match(/^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?$/)
  if (match) {
    const [, year, month, day] = match
    return {
      date: `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`,
      dateConfidence: rawValue === cleaned ? "exact" : "approx",
    }
  }

  match = cleaned.match(/^(\d{4})[-/年](\d{1,2})月?$/)
  if (match) {
    const [, year, month] = match
    return {
      date: `${year}-${month.padStart(2, "0")}`,
      dateConfidence: "approx",
    }
  }

  match = cleaned.match(/^(\d{4})年?$/)
  if (match) {
    return {
      date: match[1] ?? "",
      dateConfidence: "approx",
    }
  }

  return {
    date: "",
    dateConfidence: "unknown",
    note: `原始日期：${rawValue.trim()}`,
  }
}

export function parseTimelineFromMarkdown(md: string): TimelineParseResult {
  const tables = parseMarkdownTables(md)
  const warnings: string[] = []

  for (const table of tables) {
    const dateIndex = findHeaderIndex(table.headers, TIMELINE_HEADER_ALIASES.date)
    const eventIndex = findHeaderIndex(table.headers, TIMELINE_HEADER_ALIASES.event)
    const partiesIndex = findHeaderIndex(table.headers, TIMELINE_HEADER_ALIASES.parties)
    const refsIndex = findHeaderIndex(table.headers, TIMELINE_HEADER_ALIASES.refs)

    if ([dateIndex, eventIndex, partiesIndex, refsIndex].some((index) => index < 0)) {
      continue
    }

    const events = table.rows.map((row, index) => {
      const rawDate = row[dateIndex]?.trim() ?? ""
      const parsedDate = parseDateValue(rawDate)

      if (!row[eventIndex]?.trim()) {
        warnings.push(`第 ${index + 1} 行缺少“事件”`)
      }

      return {
        date: parsedDate.date,
        dateConfidence: parsedDate.dateConfidence,
        event: row[eventIndex]?.trim() ?? "",
        parties: splitPartyValues(row[partiesIndex] ?? ""),
        refs: splitRefValues(row[refsIndex] ?? "").map((item) => normalizePath(item.replace(/^\.\//, ""))),
        notes: parsedDate.note,
      } satisfies Partial<TimelineEvent>
    })

    return {
      events,
      warnings,
    }
  }

  return {
    events: [],
    warnings: ["未解析到时间线表格，请检查输出格式"],
  }
}
