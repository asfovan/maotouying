import { describe, expect, it } from "vitest"
import {
  buildEvidencePagination,
  buildOrderedEvidencePaths,
  analyzeEvidenceSources,
  collectEvidencePathsFromBook,
  collectReferencedAvailableEvidencePaths,
  getEvidenceSourceIssues,
  isEvidencePrintablePath,
  isEvidenceSourcePath,
  mergeManualPageOrder,
  normalizeEvidencePathForOrdering,
} from "@/lib/evidence-pagination"
import type { EvidenceBook } from "@/types/evidence"

const sampleBook: EvidenceBook = {
  headerLeft: "(2026)京01民初1号",
  headerRight: "张三",
  updatedAt: "2026-04-24T10:00:00.000Z",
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
      tableEntries: [
        {
          id: "entry-1",
          proofItemId: "proof-1",
          number: "1.1",
          name: "聊天记录",
          dates: [],
          content: "聊天记录",
          filePaths: ["evidence/微信聊天2.jpg", "./evidence/微信聊天1.jpg"],
          pageNumbers: undefined,
          source: "自有",
          isPlaceholder: false,
        },
        {
          id: "entry-2",
          proofItemId: "proof-1",
          number: "1.2",
          name: "付款记录",
          dates: [],
          content: "付款记录",
          filePaths: ["材料/付款记录.pdf"],
          pageNumbers: undefined,
          source: "自有",
          isPlaceholder: false,
        },
      ],
    },
  ],
}

describe("evidence-pagination", () => {
  it("preserves safe subdirectories and rejects absolute or traversing references", () => {
    expect(normalizeEvidencePathForOrdering("evidence/ocr-images/08-催告函.docx.pdf")).toBe(
      "evidence/ocr-images/08-催告函.docx.pdf",
    )
    expect(normalizeEvidencePathForOrdering("./ocr-images/08-催告函.docx.pdf")).toBe(
      "evidence/ocr-images/08-催告函.docx.pdf",
    )
    expect(normalizeEvidencePathForOrdering("../案件外.pdf")).toBe("")
    expect(normalizeEvidencePathForOrdering("/cases/demo/evidence/付款记录.pdf")).toBe("")
    expect(normalizeEvidencePathForOrdering("C:/cases/demo/evidence/付款记录.pdf")).toBe("")
  })

  it("builds ordered evidence paths using tracked order and cluster sorting", () => {
    const orderedPaths = buildOrderedEvidencePaths(collectEvidencePathsFromBook(sampleBook), [
      "evidence/微信聊天1.jpg",
      "evidence/微信聊天2.jpg",
      "evidence/微信聊天3.jpg",
      "evidence/付款记录.pdf",
      "evidence/收据2.jpg",
      "evidence/收据1.jpg",
    ])

    expect(orderedPaths).toEqual([
      "evidence/微信聊天1.jpg",
      "evidence/微信聊天2.jpg",
      "evidence/微信聊天3.jpg",
      "evidence/付款记录.pdf",
      "evidence/收据1.jpg",
      "evidence/收据2.jpg",
    ])
  })

  it("filters pagination sources to files both referenced in the table and present in evidence/", () => {
    expect(
      collectReferencedAvailableEvidencePaths(sampleBook, [
        "evidence/微信聊天1.jpg",
        "evidence/微信聊天2.jpg",
        "evidence/微信聊天3.jpg",
        "evidence/付款记录.pdf",
        "evidence/未引用材料.jpg",
      ]),
    ).toEqual([
      "evidence/微信聊天1.jpg",
      "evidence/微信聊天2.jpg",
    ])
  })

  it("preserves nested evidence paths and reports incomplete source sets", () => {
    const nestedBook: EvidenceBook = {
      ...sampleBook,
      groups: [
        {
          ...sampleBook.groups[0]!,
          tableEntries: [
            {
              ...sampleBook.groups[0]!.tableEntries[0]!,
              filePaths: [
                "evidence/ocr-images/08-催告函.docx.pdf",
                "evidence/说明.docx",
                "evidence/缺失.pdf",
                "../案件外.pdf",
                "evidence/ocr-images/08-催告函.docx.pdf",
              ],
            },
          ],
        },
      ],
    }

    expect(
      analyzeEvidenceSources(nestedBook, [
        "evidence/ocr-images/08-催告函.docx.pdf",
        "evidence/说明.docx",
      ]),
    ).toEqual({
      boundPaths: [
        "evidence/ocr-images/08-催告函.docx.pdf",
        "evidence/说明.docx",
        "evidence/缺失.pdf",
      ],
      availablePaths: [
        "evidence/ocr-images/08-催告函.docx.pdf",
        "evidence/说明.docx",
      ],
      printablePaths: ["evidence/ocr-images/08-催告函.docx.pdf"],
      missingPaths: ["evidence/缺失.pdf"],
      unsupportedPaths: ["evidence/说明.docx"],
      invalidPaths: ["../案件外.pdf"],
    })

    expect(
      getEvidenceSourceIssues(
        analyzeEvidenceSources(nestedBook, [
          "evidence/ocr-images/08-催告函.docx.pdf",
          "evidence/说明.docx",
        ]),
      ),
    ).toContainEqual({
      filePath: "../案件外.pdf",
      reason: "引用路径非法或超出 evidence 目录",
    })
  })

  it("ignores referenced files that are no longer present in evidence/", () => {
    expect(
      buildOrderedEvidencePaths(
        [...collectEvidencePathsFromBook(sampleBook), "evidence/不存在.pdf"],
        [
          "evidence/微信聊天1.jpg",
          "evidence/微信聊天2.jpg",
          "evidence/付款记录.pdf",
        ],
      ),
    ).toEqual([
      "evidence/微信聊天1.jpg",
      "evidence/微信聊天2.jpg",
      "evidence/付款记录.pdf",
    ])
  })

  it("derives sequential page assignments from ordered files", () => {
    const result = buildEvidencePagination(
      [
        "evidence/微信聊天1.jpg",
        "evidence/微信聊天2.jpg",
        "evidence/付款记录.pdf",
      ],
      {
        "evidence/付款记录.pdf": 12,
      },
    )

    expect(result.totalPages).toBe(14)
    expect(result.items).toEqual([
      {
        filePath: "evidence/微信聊天1.jpg",
        pageCount: 1,
        startPage: 1,
        endPage: 1,
      },
      {
        filePath: "evidence/微信聊天2.jpg",
        pageCount: 1,
        startPage: 2,
        endPage: 2,
      },
      {
        filePath: "evidence/付款记录.pdf",
        pageCount: 12,
        startPage: 3,
        endPage: 14,
      },
    ])
  })

  it("uses manual page order when available and appends new files to the end", () => {
    const orderedPaths = mergeManualPageOrder(
      ["evidence/付款记录.pdf", "evidence/微信聊天2.jpg", "evidence/不存在.pdf", "evidence/微信聊天2.jpg"],
      [
        "evidence/微信聊天1.jpg",
        "evidence/微信聊天2.jpg",
        "evidence/微信聊天3.jpg",
        "evidence/付款记录.pdf",
        "evidence/收据2.jpg",
        "evidence/收据1.jpg",
      ],
      collectEvidencePathsFromBook(sampleBook),
    )

    expect(orderedPaths).toEqual([
      "evidence/付款记录.pdf",
      "evidence/微信聊天2.jpg",
      "evidence/收据1.jpg",
      "evidence/收据2.jpg",
      "evidence/微信聊天1.jpg",
      "evidence/微信聊天3.jpg",
    ])
  })

  it("falls back to automatic ordering when manual page order is empty", () => {
    expect(
      mergeManualPageOrder(
        null,
        [
          "evidence/微信聊天1.jpg",
          "evidence/微信聊天2.jpg",
          "evidence/微信聊天3.jpg",
          "evidence/付款记录.pdf",
        ],
        collectEvidencePathsFromBook(sampleBook),
      ),
    ).toEqual([
      "evidence/微信聊天1.jpg",
      "evidence/微信聊天2.jpg",
      "evidence/微信聊天3.jpg",
      "evidence/付款记录.pdf",
    ])
  })

  it("classifies source and printable evidence extensions", () => {
    expect(isEvidenceSourcePath("evidence/扫描件.pdf")).toBe(true)
    expect(isEvidenceSourcePath("evidence/证据说明.docx")).toBe(true)
    expect(isEvidenceSourcePath("evidence/notes.txt")).toBe(false)

    expect(isEvidencePrintablePath("evidence/扫描件.pdf")).toBe(true)
    expect(isEvidencePrintablePath("evidence/拍照.jpg")).toBe(true)
    expect(isEvidencePrintablePath("evidence/证据说明.docx")).toBe(false)
  })
})
