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

describe("evidence-book-store OCR", () => {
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
})
