import { beforeEach, describe, expect, it, vi } from "vitest"
import type { EvidenceBook } from "@/types/evidence"

const fsMocks = vi.hoisted(() => ({
  listDirectory: vi.fn(),
  readFile: vi.fn(),
  saveAssistantContent: vi.fn(),
  writeFile: vi.fn(),
}))

const documentMocks = vi.hoisted(() => ({
  getPdfPageCount: vi.fn(),
  readDocumentAsMarkdown: vi.fn(),
}))

const bookStoreMocks = vi.hoisted(() => ({
  addTableEntry: vi.fn(),
  applyPageMap: vi.fn(),
  cleanupStaleEvidenceReferences: vi.fn(),
  deleteGroup: vi.fn(),
  deleteProofItem: vi.fn(),
  getEvidenceFileSyncStatus: vi.fn(),
  readEvidenceBook: vi.fn(),
  readPageCountMap: vi.fn(),
  readPageMap: vi.fn(),
  readPageOrder: vi.fn(),
  removeTableEntry: vi.fn(),
  setTableEntries: vi.fn(),
  updateEvidenceBookMeta: vi.fn(),
  updateProofItemStatus: vi.fn(),
  updateTableEntry: vi.fn(),
  upsertGroup: vi.fn(),
  upsertProofItem: vi.fn(),
  writePageCountMap: vi.fn(),
  writePageMap: vi.fn(),
  writePageOrder: vi.fn(),
}))

const paginationMocks = vi.hoisted(() => ({
  buildEvidencePagination: vi.fn(),
  collectEvidencePathsFromBook: vi.fn(),
  collectReferencedAvailableEvidencePaths: vi.fn(),
  isEvidenceSourcePath: vi.fn(),
  mergeManualPageOrder: vi.fn(),
}))

const ocrMocks = vi.hoisted(() => ({
  getOcrAvailability: vi.fn(),
}))

const toastMocks = vi.hoisted(() => ({
  showToast: vi.fn(),
}))

const appStoreState = vi.hoisted(() => ({
  bumpDataVersion: vi.fn(),
}))

const useAppStoreMock = vi.hoisted(() =>
  Object.assign(vi.fn(), {
    getState: () => appStoreState,
  }),
)

vi.mock("@/commands/fs", () => ({
  listDirectory: fsMocks.listDirectory,
  readFile: fsMocks.readFile,
  saveAssistantContent: fsMocks.saveAssistantContent,
  writeFile: fsMocks.writeFile,
}))

vi.mock("@/commands/documents", () => ({
  getPdfPageCount: documentMocks.getPdfPageCount,
  readDocumentAsMarkdown: documentMocks.readDocumentAsMarkdown,
}))

vi.mock("@/lib/evidence-book-store", () => ({
  addTableEntry: bookStoreMocks.addTableEntry,
  applyPageMap: bookStoreMocks.applyPageMap,
  cleanupStaleEvidenceReferences: bookStoreMocks.cleanupStaleEvidenceReferences,
  deleteGroup: bookStoreMocks.deleteGroup,
  deleteProofItem: bookStoreMocks.deleteProofItem,
  getEvidenceFileSyncStatus: bookStoreMocks.getEvidenceFileSyncStatus,
  readEvidenceBook: bookStoreMocks.readEvidenceBook,
  readPageCountMap: bookStoreMocks.readPageCountMap,
  readPageMap: bookStoreMocks.readPageMap,
  readPageOrder: bookStoreMocks.readPageOrder,
  removeTableEntry: bookStoreMocks.removeTableEntry,
  setTableEntries: bookStoreMocks.setTableEntries,
  updateEvidenceBookMeta: bookStoreMocks.updateEvidenceBookMeta,
  updateProofItemStatus: bookStoreMocks.updateProofItemStatus,
  updateTableEntry: bookStoreMocks.updateTableEntry,
  upsertGroup: bookStoreMocks.upsertGroup,
  upsertProofItem: bookStoreMocks.upsertProofItem,
  writePageCountMap: bookStoreMocks.writePageCountMap,
  writePageMap: bookStoreMocks.writePageMap,
  writePageOrder: bookStoreMocks.writePageOrder,
}))

vi.mock("@/lib/evidence-export", () => ({
  buildEvidenceTableMarkdown: vi.fn(),
}))

vi.mock("@/lib/evidence-matching", () => ({
  matchProofItem: vi.fn(),
}))

vi.mock("@/lib/evidence-display", () => ({
  formatEvidenceReferences: vi.fn(() => ""),
  stripEvidenceFileNames: vi.fn((value: string) => value),
}))

vi.mock("@/lib/evidence-pagination", () => ({
  buildEvidencePagination: paginationMocks.buildEvidencePagination,
  collectEvidencePathsFromBook: paginationMocks.collectEvidencePathsFromBook,
  collectReferencedAvailableEvidencePaths: paginationMocks.collectReferencedAvailableEvidencePaths,
  isEvidenceSourcePath: paginationMocks.isEvidenceSourcePath,
  mergeManualPageOrder: paginationMocks.mergeManualPageOrder,
}))

vi.mock("@/hooks/use-llm-config-for-ocr", () => ({
  getOcrAvailability: ocrMocks.getOcrAvailability,
}))

vi.mock("@/lib/llm-config", () => ({
  validateChatLlmConfig: vi.fn(() => null),
}))

vi.mock("@/stores/app-store", () => ({
  useAppStore: useAppStoreMock,
}))

vi.mock("@/stores/toast-store", () => ({
  showToast: toastMocks.showToast,
}))

import { useEvidenceBookStore } from "@/stores/evidence-book-store"

const emptyBook: EvidenceBook = {
  groups: [],
  updatedAt: "2026-04-24T00:00:00.000Z",
}

const bookWithBoundFiles: EvidenceBook = {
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
          name: "付款记录",
          dates: [],
          content: "付款记录",
          filePaths: ["evidence/付款记录.pdf"],
          pageNumbers: undefined,
          source: "自有",
          isPlaceholder: false,
        },
      ],
    },
  ],
  updatedAt: "2026-04-24T00:00:00.000Z",
}

describe("evidence-book-store", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useEvidenceBookStore.getState().resetForNewCase("/cases/demo")

    ocrMocks.getOcrAvailability.mockReturnValue({
      engine: "glm",
      config: {
        engine: "glm",
        apiUrl: "https://example.com/ocr",
        apiKey: "test-key",
        model: "glm-ocr",
      },
    })
    paginationMocks.isEvidenceSourcePath.mockImplementation((path: string) => /\.(pdf|jpe?g|png|docx)$/i.test(path))
    paginationMocks.collectReferencedAvailableEvidencePaths.mockImplementation((_book: EvidenceBook, availablePaths: string[]) => availablePaths)
    bookStoreMocks.readEvidenceBook.mockResolvedValue(emptyBook)
    toastMocks.showToast.mockReturnValue(1)
  })

  it("keeps the evidence book in setup mode when one OCR file fails mid-run", async () => {
    const ocrArtifacts: Array<{ name: string; path: string; is_dir: boolean }> = []

    fsMocks.listDirectory.mockImplementation(async (path: string) => {
      if (path.endsWith("/evidence")) {
        return [
          { name: "证据1.pdf", path: "/cases/demo/evidence/证据1.pdf", is_dir: false },
          { name: "证据2.jpg", path: "/cases/demo/evidence/证据2.jpg", is_dir: false },
        ]
      }

      if (path.endsWith("/.zhenguo/ocr")) {
        return ocrArtifacts
      }

      return []
    })

    documentMocks.readDocumentAsMarkdown
      .mockResolvedValueOnce({
        markdown: "第一页 OCR 文本",
        usedOcr: true,
        warnings: [],
      })
      .mockRejectedValueOnce(new Error("GLM-OCR 请求超时（180 秒）。请稍后重试。"))

    fsMocks.writeFile.mockImplementation(async (path: string) => {
      ocrArtifacts.push({
        name: path.split("/").pop() ?? "unknown.txt",
        path,
        is_dir: false,
      })
    })

    await useEvidenceBookStore.getState().startOcr("/cases/demo")

    expect(documentMocks.readDocumentAsMarkdown).toHaveBeenCalledTimes(2)
    expect(fsMocks.writeFile).toHaveBeenCalledTimes(1)
    expect(useEvidenceBookStore.getState()).toMatchObject({
      phase: "setup",
      error: null,
      ocrProgress: {
        done: 0,
        total: 0,
        currentFile: "",
      },
    })
    expect(appStoreState.bumpDataVersion).toHaveBeenCalledTimes(1)
    expect(toastMocks.showToast).toHaveBeenCalledWith(
      expect.stringContaining("证据2.jpg 处理失败"),
      "error",
    )
  })

  it("computes pagination only from files bound in the evidence table", async () => {
    const paginationResult = {
      items: [
        {
          filePath: "evidence/付款记录.pdf",
          pageCount: 3,
          startPage: 1,
          endPage: 3,
        },
      ],
      pageMap: {
        "evidence/付款记录.pdf": 1,
      },
      pageCountMap: {
        "evidence/付款记录.pdf": 3,
      },
      totalPages: 3,
    }

    useEvidenceBookStore.setState({
      book: bookWithBoundFiles,
      pageOrder: null,
    })
    fsMocks.listDirectory.mockResolvedValue([
      { name: "付款记录.pdf", path: "/cases/demo/evidence/付款记录.pdf", is_dir: false },
      { name: "未绑定材料.jpg", path: "/cases/demo/evidence/未绑定材料.jpg", is_dir: false },
    ])
    paginationMocks.collectReferencedAvailableEvidencePaths.mockReturnValue(["evidence/付款记录.pdf"])
    paginationMocks.collectEvidencePathsFromBook.mockReturnValue(["evidence/付款记录.pdf"])
    paginationMocks.mergeManualPageOrder.mockReturnValue(["evidence/付款记录.pdf"])
    paginationMocks.buildEvidencePagination.mockReturnValue(paginationResult)
    documentMocks.getPdfPageCount.mockResolvedValue(3)
    bookStoreMocks.readEvidenceBook.mockResolvedValue(bookWithBoundFiles)

    await useEvidenceBookStore.getState().computePageNumbers("/cases/demo", { silent: true })

    expect(paginationMocks.collectReferencedAvailableEvidencePaths).toHaveBeenCalledWith(
      bookWithBoundFiles,
      ["evidence/付款记录.pdf", "evidence/未绑定材料.jpg"],
    )
    expect(paginationMocks.mergeManualPageOrder).toHaveBeenCalledWith(
      null,
      ["evidence/付款记录.pdf"],
      ["evidence/付款记录.pdf"],
    )
    expect(bookStoreMocks.writePageMap).toHaveBeenCalledWith("/cases/demo", paginationResult.pageMap)
    expect(bookStoreMocks.writePageCountMap).toHaveBeenCalledWith("/cases/demo", paginationResult.pageCountMap)
  })
})
