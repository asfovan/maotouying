import { describe, expect, it } from "vitest"
import { buildEvidenceTableMarkdown } from "@/lib/evidence-export"
import type { EvidenceBook } from "@/types/evidence"

const sampleBook: EvidenceBook = {
  petitioner: "张三",
  caseNumber: "(2026)京01民再1号",
  submissionDate: "2026-04-23",
  updatedAt: "2026-04-23T10:00:00.000Z",
  groups: [
    {
      id: "group-1",
      groupNumber: 1,
      proves: "证明双方存在委托合同关系",
      proofItems: [],
      tableEntries: [
        {
          id: "entry-1",
          proofItemId: "proof-1",
          number: "1.1",
          name: "委托合同|扫描件",
          dates: ["2024-01-02", "2024-01-03"],
          content: "签约过程\n及主要条款",
          filePaths: ["evidence/合同.pdf", "evidence/聊天记录.png"],
          pageNumbers: "3-4",
          source: "自有",
          isPlaceholder: false,
        },
      ],
    },
    {
      id: "group-2",
      groupNumber: 2,
      proves: "",
      proofItems: [],
      tableEntries: [],
    },
  ],
}

describe("evidence-export", () => {
  it("builds markdown tables from evidence table entries", () => {
    const markdown = buildEvidenceTableMarkdown(sampleBook, { exportedAt: "2026-04-23 18:00:00" })

    expect(markdown).toContain("# 证据表")
    expect(markdown).toContain("- 证据表条目数：1")
    expect(markdown).toContain("## 第 1 组")
    expect(markdown).toContain("| 编号 | 证据名称 | 内容及证明对象 | 来源 | 页码 |")
    expect(markdown).toContain(
      "| 1.1 | 委托合同\\|扫描件；文件：合同.pdf、聊天记录.png；日期：2024-01-02、2024-01-03 | 签约过程 及主要条款 | 自有 | 3-4 |",
    )
  })

  it("renders empty groups with a fallback note", () => {
    const markdown = buildEvidenceTableMarkdown(sampleBook, { exportedAt: "2026-04-23 18:00:00" })

    expect(markdown).toContain("## 第 2 组")
    expect(markdown).toContain("- 证明对象：未填写")
    expect(markdown).toContain("该组尚未生成证据表条目。")
  })

  it("uses manual page overrides when exporting", () => {
    const markdown = buildEvidenceTableMarkdown(
      {
        ...sampleBook,
        groups: [
          {
            ...sampleBook.groups[0]!,
            tableEntries: [
              {
                ...sampleBook.groups[0]!.tableEntries[0]!,
                pageNumbers: "3-4",
                manualPageNumbers: "7-8",
              },
            ],
          },
          sampleBook.groups[1]!,
        ],
      },
      { exportedAt: "2026-04-23 18:00:00" },
    )

    expect(markdown).toContain("| 1.1 | 委托合同\\|扫描件；文件：合同.pdf、聊天记录.png；日期：2024-01-02、2024-01-03 | 签约过程 及主要条款 | 自有 | 7-8 |")
  })
})
