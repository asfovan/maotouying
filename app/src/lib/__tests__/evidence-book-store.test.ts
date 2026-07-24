import { beforeEach, describe, expect, it, vi } from "vitest"
import type { WorkflowRunPermit } from "@/lib/workflow-authorization"
import type { EvidenceBook } from "@/types/evidence"

const TEST_PERMIT = {} as WorkflowRunPermit

const fsMocks = vi.hoisted(() => ({
  listDirectory: vi.fn(),
}))

const jsonMocks = vi.hoisted(() => ({
  nextId: vi.fn(),
  readJsonFile: vi.fn(),
  writeJsonFile: vi.fn(),
}))

const authorizationMocks = vi.hoisted(() => ({
  assertWorkflowAction: vi.fn(),
  assertWorkflowRunPermit: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  listDirectory: fsMocks.listDirectory,
}))

vi.mock("@/lib/json-file-store", () => ({
  nextId: jsonMocks.nextId,
  readJsonFile: jsonMocks.readJsonFile,
  writeJsonFile: jsonMocks.writeJsonFile,
}))

vi.mock("@/lib/workflow-authorization", () => ({
  assertWorkflowAction: authorizationMocks.assertWorkflowAction,
  assertWorkflowRunPermit: authorizationMocks.assertWorkflowRunPermit,
}))

import {
  applyPageMap,
  checkpointEvidenceMatchBatch,
  cleanupStaleEvidenceReferences,
  getEvidenceFileSyncStatus,
  readEvidenceBook,
  updateTableEntry,
} from "@/lib/evidence-book-store"

const sampleBook: EvidenceBook = {
  headerLeft: "(2026)京01民再1号",
  headerRight: "张三",
  updatedAt: "2026-04-23T10:00:00.000Z",
  groups: [
    {
      id: "group-1",
      groupNumber: 1,
      proves: "证明委托合同关系",
      proofItems: [
        {
          id: "proof-1",
          sequence: 1,
          content: "双方存在委托合同关系",
          status: "matched",
        },
      ],
      tableEntries: [
        {
          id: "entry-1",
          proofItemId: "proof-1",
          number: "1.1",
          name: "二审裁定",
          dates: [],
          content: "裁定内容",
          filePaths: ["evidence/二审裁定.pdf"],
          pageNumbers: undefined,
          source: "自有",
          isPlaceholder: false,
        },
        {
          id: "entry-2",
          proofItemId: "proof-1",
          number: "1.2",
          name: "合同附件",
          dates: [],
          content: "附件内容",
          filePaths: ["合同1.jpg", "合同2.jpg"],
          pageNumbers: undefined,
          source: "自有",
          isPlaceholder: false,
        },
      ],
    },
  ],
}

describe("evidence-book-store", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    jsonMocks.nextId.mockImplementation((_prefix: string, existing: string[]) => `generated-${existing.length + 1}`)
  })

  it("applies multi-page PDF ranges using page-count.json", async () => {
    jsonMocks.readJsonFile.mockImplementation(async (path: string, fallback: unknown) => {
      if (path.endsWith("/.zhenguo/evidence-book.json")) {
        return sampleBook
      }
      if (path.endsWith("/.zhenguo/page-map.json")) {
        return {
          "evidence/二审裁定.pdf": 16,
          "evidence/合同1.jpg": 28,
          "evidence/合同2.jpg": 29,
        }
      }
      if (path.endsWith("/.zhenguo/page-count.json")) {
        return {
          "evidence/二审裁定.pdf": 12,
        }
      }
      return fallback
    })

    await applyPageMap("/cases/demo")

    expect(authorizationMocks.assertWorkflowAction).toHaveBeenCalledWith(
      "evidence_book",
      "prepare",
    )
    expect(jsonMocks.writeJsonFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/evidence-book.json",
      expect.objectContaining({
        groups: [
          expect.objectContaining({
            tableEntries: [
              expect.objectContaining({
                id: "entry-1",
                pageNumbers: "16-27",
              }),
              expect.objectContaining({
                id: "entry-2",
                pageNumbers: "28-29",
              }),
            ],
          }),
        ],
      }),
    )
  })

  it("keeps old single-page behavior when page-count.json is absent", async () => {
    jsonMocks.readJsonFile.mockImplementation(async (path: string, fallback: unknown) => {
      if (path.endsWith("/.zhenguo/evidence-book.json")) {
        return sampleBook
      }
      if (path.endsWith("/.zhenguo/page-map.json")) {
        return {
          "evidence/合同1.jpg": 3,
          "evidence/合同2.jpg": 4,
        }
      }
      if (path.endsWith("/.zhenguo/page-count.json")) {
        return {}
      }
      return fallback
    })

    await applyPageMap("/cases/demo")

    expect(jsonMocks.writeJsonFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/evidence-book.json",
      expect.objectContaining({
        groups: [
          expect.objectContaining({
            tableEntries: expect.arrayContaining([
              expect.objectContaining({
                id: "entry-2",
                pageNumbers: "3-4",
              }),
            ]),
          }),
        ],
      }),
    )
  })

  it("compresses discontinuous page runs into segmented ranges", async () => {
    jsonMocks.readJsonFile.mockImplementation(async (path: string, fallback: unknown) => {
      if (path.endsWith("/.zhenguo/evidence-book.json")) {
        return {
          ...sampleBook,
          groups: [
            {
              ...sampleBook.groups[0]!,
              tableEntries: [
                {
                  ...sampleBook.groups[0]!.tableEntries[0]!,
                  filePaths: ["evidence/二审裁定.pdf", "evidence/补充材料.pdf"],
                },
              ],
            },
          ],
        } satisfies EvidenceBook
      }
      if (path.endsWith("/.zhenguo/page-map.json")) {
        return {
          "evidence/二审裁定.pdf": 16,
          "evidence/补充材料.pdf": 36,
        }
      }
      if (path.endsWith("/.zhenguo/page-count.json")) {
        return {
          "evidence/二审裁定.pdf": 12,
          "evidence/补充材料.pdf": 9,
        }
      }
      return fallback
    })

    await applyPageMap("/cases/demo")

    expect(jsonMocks.writeJsonFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/evidence-book.json",
      expect.objectContaining({
        groups: [
          expect.objectContaining({
            tableEntries: expect.arrayContaining([
              expect.objectContaining({
                id: "entry-1",
                pageNumbers: "16-27、36-44",
              }),
            ]),
          }),
        ],
      }),
    )
  })

  it("preserves manual page overrides when automatic pagination refreshes", async () => {
    jsonMocks.readJsonFile.mockImplementation(async (path: string, fallback: unknown) => {
      if (path.endsWith("/.zhenguo/evidence-book.json")) {
        return {
          ...sampleBook,
          groups: [
            {
              ...sampleBook.groups[0]!,
              tableEntries: [
                {
                  ...sampleBook.groups[0]!.tableEntries[0]!,
                  pageNumbers: "46",
                  manualPageNumbers: "47",
                },
              ],
            },
          ],
        } satisfies EvidenceBook
      }
      if (path.endsWith("/.zhenguo/page-map.json")) {
        return {
          "evidence/二审裁定.pdf": 48,
        }
      }
      if (path.endsWith("/.zhenguo/page-count.json")) {
        return {}
      }
      return fallback
    })

    await applyPageMap("/cases/demo")

    expect(jsonMocks.writeJsonFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/evidence-book.json",
      expect.objectContaining({
        groups: [
          expect.objectContaining({
            tableEntries: expect.arrayContaining([
              expect.objectContaining({
                id: "entry-1",
                pageNumbers: "48",
                manualPageNumbers: "47",
              }),
            ]),
          }),
        ],
      }),
    )
  })

  it("moves legacy page text into manual overrides when automatic pagination is unavailable", async () => {
    jsonMocks.readJsonFile.mockImplementation(async (path: string, fallback: unknown) => {
      if (path.endsWith("/.zhenguo/evidence-book.json")) {
        return {
          ...sampleBook,
          groups: [
            {
              ...sampleBook.groups[0]!,
              tableEntries: [
                {
                  ...sampleBook.groups[0]!.tableEntries[0]!,
                  pageNumbers: "16、17、18、19、20、21、22、23、24、25、26、27、36、37、38、39、40、41、42、43、44",
                },
              ],
            },
          ],
        } satisfies EvidenceBook
      }
      return fallback
    })

    await expect(readEvidenceBook("/cases/demo")).resolves.toEqual(
      expect.objectContaining({
        groups: [
          expect.objectContaining({
            tableEntries: expect.arrayContaining([
              expect.objectContaining({
                id: "entry-1",
                pageNumbers: undefined,
                manualPageNumbers: "16-27、36-44",
              }),
            ]),
          }),
        ],
      }),
    )
  })

  it("migrates legacy page text into manual overrides when it differs from automatic pagination", async () => {
    jsonMocks.readJsonFile.mockImplementation(async (path: string, fallback: unknown) => {
      if (path.endsWith("/.zhenguo/evidence-book.json")) {
        return {
          ...sampleBook,
          groups: [
            {
              ...sampleBook.groups[0]!,
              tableEntries: [
                {
                  ...sampleBook.groups[0]!.tableEntries[0]!,
                  pageNumbers: "46-47",
                },
              ],
            },
          ],
        } satisfies EvidenceBook
      }
      if (path.endsWith("/.zhenguo/page-map.json")) {
        return {
          "evidence/二审裁定.pdf": 46,
        }
      }
      if (path.endsWith("/.zhenguo/page-count.json")) {
        return {}
      }
      return fallback
    })

    await expect(readEvidenceBook("/cases/demo")).resolves.toEqual(
      expect.objectContaining({
        groups: [
          expect.objectContaining({
            tableEntries: expect.arrayContaining([
              expect.objectContaining({
                id: "entry-1",
                pageNumbers: "46",
                manualPageNumbers: "46-47",
              }),
            ]),
          }),
        ],
      }),
    )
  })

  it("clears manual page overrides when manualPageNumbers is explicitly undefined", async () => {
    let currentBook: EvidenceBook = {
      ...sampleBook,
      groups: [
        {
          ...sampleBook.groups[0]!,
          tableEntries: [
            {
              ...sampleBook.groups[0]!.tableEntries[0]!,
              pageNumbers: "46",
              manualPageNumbers: "47",
            },
          ],
        },
      ],
    }

    jsonMocks.readJsonFile.mockImplementation(async (path: string, fallback: unknown) => {
      if (path.endsWith("/.zhenguo/evidence-book.json")) {
        return currentBook
      }
      if (path.endsWith("/.zhenguo/page-map.json")) {
        return {
          "evidence/二审裁定.pdf": 46,
        }
      }
      if (path.endsWith("/.zhenguo/page-count.json")) {
        return {}
      }
      return fallback
    })
    jsonMocks.writeJsonFile.mockImplementation(async (path: string, value: unknown) => {
      if (path.endsWith("/.zhenguo/evidence-book.json")) {
        currentBook = value as EvidenceBook
      }
    })

    await updateTableEntry("/cases/demo", "group-1", "entry-1", {
      manualPageNumbers: undefined,
    })

    expect(currentBook.groups[0]!.tableEntries[0]).toEqual(
      expect.objectContaining({
        id: "entry-1",
        pageNumbers: "46",
        manualPageNumbers: undefined,
      }),
    )
  })

  it("recomputes placeholder state from the latest name, content, and file bindings", async () => {
    let currentBook: EvidenceBook = {
      ...sampleBook,
      groups: [
        {
          ...sampleBook.groups[0]!,
          proofItems: [
            {
              ...sampleBook.groups[0]!.proofItems[0]!,
              status: "unmatched",
            },
          ],
          tableEntries: [
            {
              ...sampleBook.groups[0]!.tableEntries[0]!,
              name: "待补充",
              content: "",
              filePaths: [],
              isPlaceholder: true,
            },
          ],
        },
      ],
    }

    jsonMocks.readJsonFile.mockImplementation(async (path: string, fallback: unknown) =>
      path.endsWith("/.zhenguo/evidence-book.json") ? currentBook : fallback,
    )
    jsonMocks.writeJsonFile.mockImplementation(async (path: string, value: unknown) => {
      if (path.endsWith("/.zhenguo/evidence-book.json")) {
        currentBook = value as EvidenceBook
      }
    })

    await updateTableEntry("/cases/demo", "group-1", "entry-1", {
      filePaths: ["evidence/付款凭证.pdf"],
    })
    expect(currentBook.groups[0]!.tableEntries[0]!.isPlaceholder).toBe(true)

    await updateTableEntry("/cases/demo", "group-1", "entry-1", {
      content: "证明付款事实",
    })
    expect(currentBook.groups[0]!.tableEntries[0]!.isPlaceholder).toBe(true)

    await updateTableEntry("/cases/demo", "group-1", "entry-1", {
      name: "付款凭证",
    })
    expect(currentBook.groups[0]!.tableEntries[0]!.isPlaceholder).toBe(false)

    await updateTableEntry("/cases/demo", "group-1", "entry-1", {
      name: "",
    })
    expect(currentBook.groups[0]!.tableEntries[0]!.isPlaceholder).toBe(true)
    expect(authorizationMocks.assertWorkflowAction).toHaveBeenCalledWith(
      "evidence_book",
      "mutate",
    )
  })

  it("commits match status, table entries, and checkpoint in one JSON write", async () => {
    jsonMocks.readJsonFile.mockImplementation(async (path: string, fallback: unknown) =>
      path.endsWith("/.zhenguo/evidence-book.json") ? sampleBook : fallback,
    )

    const result = await checkpointEvidenceMatchBatch(
      "/cases/demo",
      "group-1",
      [
        {
          id: "entry-new",
          proofItemId: "proof-1",
          number: "1.1",
          name: "新匹配证据",
          dates: [],
          content: "新结果",
          filePaths: ["evidence/新证据.pdf"],
          isPlaceholder: false,
        },
      ],
      [{ itemId: "proof-1", status: "matched" }],
      {
        runId: "run-1",
        processedItemIds: ["proof-1"],
        totalItems: 1,
        complete: true,
        updatedAt: "2026-07-13T00:00:00.000Z",
      },
      TEST_PERMIT,
    )

    expect(result.matchCheckpoint).toMatchObject({ runId: "run-1", complete: true })
    expect(authorizationMocks.assertWorkflowRunPermit).toHaveBeenCalledWith(
      TEST_PERMIT,
      "evidence_book",
    )
    expect(jsonMocks.writeJsonFile).toHaveBeenCalledTimes(1)
    expect(jsonMocks.writeJsonFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/evidence-book.json",
      expect.objectContaining({
        matchCheckpoint: expect.objectContaining({ runId: "run-1", complete: true }),
        groups: [
          expect.objectContaining({
            proofItems: [expect.objectContaining({ id: "proof-1", status: "matched" })],
            tableEntries: [expect.objectContaining({ id: "entry-new", name: "新匹配证据" })],
          }),
        ],
      }),
    )
  })

  it("reports stale and untracked evidence files", async () => {
    jsonMocks.readJsonFile.mockImplementation(async (path: string, fallback: unknown) => {
      if (path.endsWith("/.zhenguo/evidence-book.json")) {
        return {
          ...sampleBook,
          groups: [
            {
              ...sampleBook.groups[0]!,
              tableEntries: [
                {
                  ...sampleBook.groups[0]!.tableEntries[0]!,
                  filePaths: ["evidence/二审裁定.pdf", "缺失材料.jpg"],
                },
              ],
            },
          ],
        } satisfies EvidenceBook
      }
      return fallback
    })
    fsMocks.listDirectory.mockResolvedValue([
      { name: "二审裁定.pdf", path: "/cases/demo/evidence/二审裁定.pdf", is_dir: false },
      { name: "新增线索.docx", path: "/cases/demo/evidence/新增线索.docx", is_dir: false },
      { name: "忽略.txt", path: "/cases/demo/evidence/忽略.txt", is_dir: false },
      { name: "archive", path: "/cases/demo/evidence/archive", is_dir: true },
    ])

    await expect(getEvidenceFileSyncStatus("/cases/demo")).resolves.toEqual({
      stalePaths: ["evidence/缺失材料.jpg"],
      untrackedFiles: ["evidence/新增线索.docx"],
      totalFiles: 2,
    })
  })

  it("cleans stale references from the evidence book and page maps", async () => {
    let currentBook: EvidenceBook = {
      ...sampleBook,
      groups: [
        {
          ...sampleBook.groups[0]!,
          tableEntries: [
            {
              ...sampleBook.groups[0]!.tableEntries[0]!,
              filePaths: ["evidence/二审裁定.pdf", "缺失材料.jpg"],
              pageNumbers: "16-27",
            },
          ],
        },
      ],
    }
    let currentPageMap: Record<string, number> = {
      "evidence/二审裁定.pdf": 16,
      "evidence/缺失材料.jpg": 40,
    }
    let currentPageCountMap: Record<string, number> = {
      "evidence/二审裁定.pdf": 12,
      "evidence/缺失材料.jpg": 2,
    }

    jsonMocks.readJsonFile.mockImplementation(async (path: string, fallback: unknown) => {
      if (path.endsWith("/.zhenguo/evidence-book.json")) {
        return currentBook
      }
      if (path.endsWith("/.zhenguo/page-map.json")) {
        return currentPageMap
      }
      if (path.endsWith("/.zhenguo/page-count.json")) {
        return currentPageCountMap
      }
      return fallback
    })
    jsonMocks.writeJsonFile.mockImplementation(async (path: string, value: unknown) => {
      if (path.endsWith("/.zhenguo/evidence-book.json")) {
        currentBook = value as EvidenceBook
      } else if (path.endsWith("/.zhenguo/page-map.json")) {
        currentPageMap = value as Record<string, number>
      } else if (path.endsWith("/.zhenguo/page-count.json")) {
        currentPageCountMap = value as Record<string, number>
      }
    })
    fsMocks.listDirectory.mockResolvedValue([
      { name: "二审裁定.pdf", path: "/cases/demo/evidence/二审裁定.pdf", is_dir: false },
    ])

    await expect(cleanupStaleEvidenceReferences("/cases/demo")).resolves.toBe(1)

    expect(currentBook).toEqual(
      expect.objectContaining({
        groups: [
          expect.objectContaining({
            tableEntries: [
              expect.objectContaining({
                filePaths: ["evidence/二审裁定.pdf"],
              }),
            ],
          }),
        ],
      }),
    )

    expect(currentPageMap).toEqual({ "evidence/二审裁定.pdf": 16 })
    expect(currentPageCountMap).toEqual({ "evidence/二审裁定.pdf": 12 })
  })
})
