import { formatEvidenceReferences } from "@/lib/evidence-display"
import { getEntryEffectivePageNumbers } from "@/lib/evidence-page-numbers"
import type { EvidenceBook, EvidenceGroup, EvidenceTableEntry } from "@/types/evidence"

function collapseWhitespace(value: string) {
  return value.replace(/\s+/g, " ").trim()
}

function escapeMarkdownTableCell(value: string) {
  return collapseWhitespace(value).replace(/\|/g, "\\|")
}

function formatEntryNameCell(entry: EvidenceTableEntry) {
  const parts = [entry.name.trim() || "待补充"]

  if (entry.filePaths.length > 0) {
    parts.push(`文件：${formatEvidenceReferences(entry.filePaths)}`)
  }

  if (entry.dates.length > 0) {
    parts.push(`日期：${entry.dates.join("、")}`)
  }

  return parts.join("；")
}

function formatEntryContentCell(entry: EvidenceTableEntry) {
  return entry.content.trim() || "—"
}

function formatEntrySourceCell(entry: EvidenceTableEntry) {
  return entry.source ?? "—"
}

function formatEntryPageCell(entry: EvidenceTableEntry) {
  return getEntryEffectivePageNumbers(entry) ?? "—"
}

function buildGroupTable(group: EvidenceGroup) {
  const lines = [
    "| 编号 | 证据名称 | 内容及证明对象 | 来源 | 页码 |",
    "| --- | --- | --- | --- | --- |",
    ...group.tableEntries.map((entry) =>
      [
        entry.number,
        formatEntryNameCell(entry),
        formatEntryContentCell(entry),
        formatEntrySourceCell(entry),
        formatEntryPageCell(entry),
      ]
        .map(escapeMarkdownTableCell)
        .join(" | "),
    ).map((line) => `| ${line} |`),
  ]

  return lines.join("\n")
}

function countTableEntries(book: EvidenceBook) {
  return book.groups.reduce((sum, group) => sum + group.tableEntries.length, 0)
}

export function buildEvidenceTableMarkdown(
  book: EvidenceBook,
  options?: {
    exportedAt?: string
  },
) {
  const exportedAt = options?.exportedAt ?? new Date().toLocaleString("zh-CN")

  return [
    "# 证据表",
    "",
    `- 导出时间：${exportedAt}`,
    `- 案号：${book.caseNumber || "未填写"}`,
    `- 再审申请人：${book.petitioner || "未填写"}`,
    `- 提交日期：${book.submissionDate || "未填写"}`,
    `- 证据组数：${book.groups.length}`,
    `- 证据表条目数：${countTableEntries(book)}`,
    "",
    ...book.groups.flatMap((group) => [
      `## 第 ${group.groupNumber} 组`,
      "",
      `- 证明对象：${group.proves || "未填写"}`,
      "",
      ...(group.tableEntries.length > 0 ? [buildGroupTable(group)] : ["该组尚未生成证据表条目。"]),
      "",
    ]),
  ].join("\n")
}
