import { describe, expect, it } from "vitest"
import { analyzeEvidenceCatalogReadiness } from "@/lib/evidence-catalog"
import type { EvidenceBook, EvidenceTableEntry } from "@/types/evidence"

function createEntry(
  id: string,
  patch: Partial<EvidenceTableEntry> = {},
): EvidenceTableEntry {
  return {
    id,
    proofItemId: "proof-1",
    number: id,
    name: "付款凭证",
    dates: [],
    content: "证明付款事实",
    filePaths: [`evidence/${id}.pdf`],
    pageNumbers: undefined,
    source: "自有",
    isPlaceholder: false,
    ...patch,
  }
}

function createBook(entries: EvidenceTableEntry[]): EvidenceBook {
  return {
    updatedAt: "2026-07-23T00:00:00.000Z",
    groups: [
      {
        id: "group-1",
        groupNumber: 1,
        proves: "证明付款事实",
        proofItems: [
          {
            id: "proof-1",
            sequence: 1,
            content: "证明付款事实",
            status: "matched",
          },
        ],
        tableEntries: entries,
      },
    ],
  }
}

describe("evidence-catalog readiness", () => {
  it("treats valid printable bindings without page numbers as ready for automatic pagination", () => {
    const entry = createEntry("entry-1")
    const readiness = analyzeEvidenceCatalogReadiness(
      createBook([entry]),
      ["evidence/entry-1.pdf"],
    )

    expect(readiness).toMatchObject({
      blockingEntryCount: 0,
      pendingEntryCount: 0,
      sourceIssueEntryCount: 0,
      firstTarget: null,
    })
  })

  it("reports matching placeholders as the primary blocker", () => {
    const readiness = analyzeEvidenceCatalogReadiness(
      createBook([
        createEntry("entry-source", { filePaths: ["evidence/missing.pdf"] }),
        createEntry("entry-pending", {
          name: "待补充",
          content: "",
          filePaths: [],
          isPlaceholder: true,
        }),
      ]),
      [],
    )

    expect(readiness.blockingEntryCount).toBe(2)
    expect(readiness.pendingEntryCount).toBe(1)
    expect(readiness.firstTarget).toEqual({
      groupId: "group-1",
      entryId: "entry-pending",
    })
    expect(readiness.blockers.find((blocker) => blocker.entryId === "entry-pending")).toMatchObject({
      pending: true,
      pendingReasons: ["缺少证据名称", "缺少内容及证明对象", "未绑定证据文件"],
    })
  })

  it("maps missing, unsupported, and invalid files back to unique evidence entries", () => {
    const readiness = analyzeEvidenceCatalogReadiness(
      createBook([
        createEntry("entry-missing", { filePaths: ["evidence/missing.pdf"] }),
        createEntry("entry-docx", { filePaths: ["evidence/source.docx"] }),
        createEntry("entry-invalid", { filePaths: ["../outside.png"] }),
      ]),
      ["evidence/source.docx"],
    )

    expect(readiness).toMatchObject({
      blockingEntryCount: 3,
      pendingEntryCount: 0,
      sourceIssueEntryCount: 3,
      firstTarget: { groupId: "group-1", entryId: "entry-missing" },
    })
    expect(readiness.sourceIssues.map((issue) => issue.reason)).toEqual(
      expect.arrayContaining([
        "文件不存在或不可读取",
        "暂不支持直接装册",
        "引用路径非法或超出 evidence 目录",
      ]),
    )
  })
})
