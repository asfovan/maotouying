import { parseMarkdownTables } from "@/lib/markdown-table-parser"
import { EVIDENCE_TYPES, type Evidence } from "@/types/evidence"
import { normalizePath } from "@/lib/path-utils"

export interface EvidenceParseResult {
  evidences: Partial<Evidence>[]
  warnings: string[]
}

const EVIDENCE_HEADER_ALIASES: Record<string, string[]> = {
  index: ["序号", "编号"],
  name: ["证据名称", "名称"],
  type: ["证据类型", "类型"],
  path: ["文件路径", "材料路径", "路径"],
  proves: ["证明内容", "证明事项"],
  source: ["来源/出处", "来源", "出处"],
}

function normalizeHeader(value: string): string {
  return value.replace(/[：:\s/]/g, "").trim()
}

function findHeaderIndex(headers: string[], aliases: string[]): number {
  const normalizedAliases = aliases.map(normalizeHeader)
  return headers.findIndex((header) => normalizedAliases.includes(normalizeHeader(header)))
}

export function parseEvidenceFromMarkdown(md: string): EvidenceParseResult {
  const tables = parseMarkdownTables(md)
  const warnings: string[] = []

  for (const table of tables) {
    const nameIndex = findHeaderIndex(table.headers, EVIDENCE_HEADER_ALIASES.name)
    const typeIndex = findHeaderIndex(table.headers, EVIDENCE_HEADER_ALIASES.type)
    const pathIndex = findHeaderIndex(table.headers, EVIDENCE_HEADER_ALIASES.path)
    const provesIndex = findHeaderIndex(table.headers, EVIDENCE_HEADER_ALIASES.proves)
    const sourceIndex = findHeaderIndex(table.headers, EVIDENCE_HEADER_ALIASES.source)

    if ([nameIndex, typeIndex, pathIndex, provesIndex, sourceIndex].some((index) => index < 0)) {
      continue
    }

    const evidences = table.rows.map((row, index) => {
      const rawType = row[typeIndex]?.trim() ?? ""
      const type = EVIDENCE_TYPES.includes(rawType as (typeof EVIDENCE_TYPES)[number]) ? rawType : "其他"
      if (rawType && type === "其他" && rawType !== "其他") {
        warnings.push(`第 ${index + 1} 行证据类型“${rawType}”无效，已归为“其他”`)
      }

      if (!row[provesIndex]?.trim()) {
        warnings.push(`第 ${index + 1} 行缺少“证明内容”`)
      }

      return {
        name: row[nameIndex]?.trim() ?? "",
        type,
        path: normalizePath((row[pathIndex] ?? "").trim().replace(/^\.\//, "")),
        proves: row[provesIndex]?.trim() ?? "",
        source: row[sourceIndex]?.trim() ?? "",
      } satisfies Partial<Evidence>
    })

    return {
      evidences,
      warnings,
    }
  }

  return {
    evidences: [],
    warnings: ["未解析到证据表格，请检查输出格式"],
  }
}
