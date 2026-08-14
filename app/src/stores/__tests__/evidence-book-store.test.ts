import { beforeEach, describe, expect, it, vi } from "vitest"
import type { WorkflowRunPermit } from "@/lib/workflow-authorization"
import type { EvidenceBook } from "@/types/evidence"
import { createAppError } from "@/lib/app-error"

const TEST_PERMIT = {} as WorkflowRunPermit

const fsMocks = vi.hoisted(() => ({
  listDirectory: vi.fn(),
  readFile: vi.fn(),
  saveAssistantContent: vi.fn(),
  writeFile: vi.fn(),
}))

const documentMocks = vi.hoisted(() => ({
  getPdfPageCount: vi.fn(),
}))

const ocrCacheMocks = vi.hoisted(() => ({
  assertCompleteSharedOcrText: vi.fn(),
  beginSharedOcrBatch: vi.fn(),
  ensureSharedOcrText: vi.fn(),
  finishSharedOcrBatch: vi.fn(),
  filterUncachedFiles: vi.fn(),
  isOcrConflictErrorMessage: vi.fn(),
  listOcrCandidates: vi.fn(),
  readGlobalOcrCache: vi.fn(),
}))

const bookStoreMocks = vi.hoisted(() => ({
  addTableEntry: vi.fn(),
  applyPageMap: vi.fn(),
  checkpointEvidenceMatchBatch: vi.fn(),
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
  analyzeEvidenceSources: vi.fn(),
  buildEvidencePagination: vi.fn(),
  collectEvidencePathsFromBook: vi.fn(),
  collectReferencedAvailableEvidencePaths: vi.fn(),
  getEvidenceSourceIssues: vi.fn(() => []),
  isEvidenceSourcePath: vi.fn(),
  mergeManualPageOrder: vi.fn(),
  normalizeEvidencePathForOrdering: vi.fn((filePath: string) => filePath),
}))

const ocrMocks = vi.hoisted(() => ({
  getOcrAvailability: vi.fn(),
}))

const matchingMocks = vi.hoisted(() => ({
  matchProofItem: vi.fn(),
}))

const toastMocks = vi.hoisted(() => ({
  showToast: vi.fn(),
}))

const authorizationMocks = vi.hoisted(() => ({
  beginWorkflowRun: vi.fn(),
  bindWorkflowRunPermitToAbortSignal: vi.fn(),
  finishWorkflowRun: vi.fn(),
}))

const appStoreState = vi.hoisted(() => ({
  bumpDataVersion: vi.fn(),
  llmConfig: {
    apiKeys: {
      openai: "test-key",
      anthropic: "",
      glm: "",
      minimax: "",
      deepseek: "",
    },
    maxContextSize: 204800,
    selectedProvider: "openai",
    selectedModel: "gpt-5.6-luna",
    thinkingLevel: "off",
    ocrApiUrl: "",
    ocrModel: "",
  },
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
}))

vi.mock("@/lib/ocr-cache", () => ({
  assertCompleteSharedOcrText: ocrCacheMocks.assertCompleteSharedOcrText,
  beginSharedOcrBatch: ocrCacheMocks.beginSharedOcrBatch,
  ensureSharedOcrText: ocrCacheMocks.ensureSharedOcrText,
  finishSharedOcrBatch: ocrCacheMocks.finishSharedOcrBatch,
  filterUncachedFiles: ocrCacheMocks.filterUncachedFiles,
  isOcrConflictErrorMessage: ocrCacheMocks.isOcrConflictErrorMessage,
  listOcrCandidates: ocrCacheMocks.listOcrCandidates,
  readGlobalOcrCache: ocrCacheMocks.readGlobalOcrCache,
}))

vi.mock("@/lib/evidence-book-store", () => ({
  addTableEntry: bookStoreMocks.addTableEntry,
  applyPageMap: bookStoreMocks.applyPageMap,
  checkpointEvidenceMatchBatch: bookStoreMocks.checkpointEvidenceMatchBatch,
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
  matchProofItem: matchingMocks.matchProofItem,
}))

vi.mock("@/lib/evidence-display", () => ({
  formatEvidenceReferences: vi.fn(() => ""),
  stripEvidenceFileNames: vi.fn((value: string) => value),
}))

vi.mock("@/lib/evidence-pagination", () => ({
  analyzeEvidenceSources: paginationMocks.analyzeEvidenceSources,
  buildEvidencePagination: paginationMocks.buildEvidencePagination,
  collectEvidencePathsFromBook: paginationMocks.collectEvidencePathsFromBook,
  collectReferencedAvailableEvidencePaths: paginationMocks.collectReferencedAvailableEvidencePaths,
  getEvidenceSourceIssues: paginationMocks.getEvidenceSourceIssues,
  isEvidenceSourcePath: paginationMocks.isEvidenceSourcePath,
  mergeManualPageOrder: paginationMocks.mergeManualPageOrder,
  normalizeEvidencePathForOrdering: paginationMocks.normalizeEvidencePathForOrdering,
}))

vi.mock("@/hooks/use-llm-config-for-ocr", () => ({
  getOcrAvailability: ocrMocks.getOcrAvailability,
  getOcrCacheExpectation: (config?: { model?: string }) => (
    config?.model ? { ocrModel: config.model } : {}
  ),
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

vi.mock("@/lib/workflow-authorization", () => ({
  beginWorkflowRun: authorizationMocks.beginWorkflowRun,
  bindWorkflowRunPermitToAbortSignal: authorizationMocks.bindWorkflowRunPermitToAbortSignal,
  finishWorkflowRun: authorizationMocks.finishWorkflowRun,
}))

import { useEvidenceBookStore } from "@/stores/evidence-book-store"
import { stopAuthenticationRuntime } from "@/lib/auth-runtime"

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
    authorizationMocks.beginWorkflowRun.mockReturnValue(TEST_PERMIT)
    authorizationMocks.bindWorkflowRunPermitToAbortSignal.mockReturnValue(vi.fn())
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
    ocrCacheMocks.beginSharedOcrBatch.mockReturnValue({
      token: "batch-1",
      casePath: "/cases/demo",
      owner: "evidence-book",
      ownerLabel: "证据册 OCR",
      scopeLabel: "evidence/",
      startedAt: Date.now(),
    })
    ocrCacheMocks.filterUncachedFiles.mockImplementation(async (files: unknown[]) => files)
    ocrCacheMocks.ensureSharedOcrText.mockResolvedValue({
      text: "OCR 文本",
      documentResult: null,
      fromCache: false,
    })
    ocrCacheMocks.assertCompleteSharedOcrText.mockImplementation((result) => {
      if (result?.documentResult?.complete === false) {
        throw createAppError("FILE_IO", "正文未完整提取")
      }
    })
    ocrCacheMocks.isOcrConflictErrorMessage.mockReturnValue(false)
    ocrCacheMocks.listOcrCandidates.mockResolvedValue([])
    ocrCacheMocks.readGlobalOcrCache.mockResolvedValue(null)
    paginationMocks.analyzeEvidenceSources.mockImplementation((_book: EvidenceBook, availablePaths: string[]) => ({
      boundPaths: availablePaths,
      availablePaths,
      printablePaths: availablePaths,
      missingPaths: [],
      unsupportedPaths: [],
      invalidPaths: [],
    }))
    bookStoreMocks.readEvidenceBook.mockResolvedValue(emptyBook)
    bookStoreMocks.updateProofItemStatus.mockResolvedValue(undefined)
    bookStoreMocks.setTableEntries.mockResolvedValue(undefined)
    bookStoreMocks.applyPageMap.mockResolvedValue(undefined)
    toastMocks.showToast.mockReturnValue(1)
  })

  it("keeps the evidence book in setup mode when one OCR file fails mid-run", async () => {
    const evidenceFiles = [
      {
        absolutePath: "/cases/demo/evidence/证据1.pdf",
        relativePath: "evidence/证据1.pdf",
        name: "证据1.pdf",
        sizeBytes: 1,
      },
      {
        absolutePath: "/cases/demo/evidence/证据2.jpg",
        relativePath: "evidence/证据2.jpg",
        name: "证据2.jpg",
        sizeBytes: 1,
      },
    ]

    ocrCacheMocks.listOcrCandidates.mockResolvedValue(evidenceFiles)
    ocrCacheMocks.filterUncachedFiles.mockResolvedValue([evidenceFiles[1]])

    ocrCacheMocks.ensureSharedOcrText
      .mockResolvedValueOnce({
        text: "第一页 OCR 文本",
        documentResult: null,
        fromCache: false,
      })
      .mockRejectedValueOnce(new Error("GLM-OCR 请求超时（180 秒）。请稍后重试。"))

    await useEvidenceBookStore.getState().startOcr("/cases/demo")

    expect(ocrCacheMocks.ensureSharedOcrText).toHaveBeenCalledTimes(2)
    expect(fsMocks.writeFile).not.toHaveBeenCalled()
    expect(useEvidenceBookStore.getState()).toMatchObject({
      phase: "setup",
      error: null,
      ocrProgress: {
        done: 0,
        total: 0,
        currentFile: "",
      },
      ocrStatus: {
        totalFiles: 2,
        cachedFiles: 1,
        uncachedFiles: 1,
      },
    })
    expect(appStoreState.bumpDataVersion).toHaveBeenCalledTimes(1)
    expect(toastMocks.showToast).toHaveBeenCalledWith(
      expect.stringContaining("证据2.jpg 处理失败"),
      "error",
    )
  })

  it("filters incremental OCR work through the shared cache module", async () => {
    const evidenceFiles = [
      {
        absolutePath: "/cases/demo/evidence/证据1.pdf",
        relativePath: "evidence/证据1.pdf",
        name: "证据1.pdf",
        sizeBytes: 1,
      },
      {
        absolutePath: "/cases/demo/evidence/证据2.jpg",
        relativePath: "evidence/证据2.jpg",
        name: "证据2.jpg",
        sizeBytes: 1,
      },
    ]

    ocrCacheMocks.listOcrCandidates.mockResolvedValue(evidenceFiles)
    ocrCacheMocks.filterUncachedFiles
      .mockResolvedValueOnce([evidenceFiles[1]])
      .mockResolvedValueOnce([])
    ocrCacheMocks.ensureSharedOcrText.mockResolvedValue({
      text: "增量 OCR 文本",
      documentResult: null,
      fromCache: false,
    })

    await useEvidenceBookStore.getState().startOcr("/cases/demo", { mode: "incremental" })

    expect(ocrCacheMocks.filterUncachedFiles).toHaveBeenCalledWith(
      evidenceFiles,
      "/cases/demo",
      expect.objectContaining({ model: "glm-ocr" }),
    )
    expect(ocrCacheMocks.ensureSharedOcrText).toHaveBeenCalledTimes(1)
    expect(ocrCacheMocks.ensureSharedOcrText).toHaveBeenCalledWith(expect.objectContaining({
      absoluteFilePath: "/cases/demo/evidence/证据2.jpg",
      batch: expect.anything(),
      casePath: "/cases/demo",
      emptyTextFallback: "（OCR 未提取到可读文本）",
      force: false,
      ocrConfig: expect.any(Object),
      onProgress: expect.any(Function),
      owner: "evidence-book",
      signal: expect.any(AbortSignal),
    }))
    expect(fsMocks.writeFile).not.toHaveBeenCalled()
    expect(useEvidenceBookStore.getState()).toMatchObject({
      phase: "ocr_done",
      ocrStatus: {
        totalFiles: 2,
        cachedFiles: 2,
        uncachedFiles: 0,
      },
    })
  })

  it("does not mark evidence OCR complete when the shared document result is partial", async () => {
    const evidenceFile = {
      absolutePath: "/cases/demo/evidence/partial.pdf",
      relativePath: "evidence/partial.pdf",
      name: "partial.pdf",
      sizeBytes: 1,
    }
    ocrCacheMocks.listOcrCandidates.mockResolvedValue([evidenceFile])
    ocrCacheMocks.filterUncachedFiles.mockResolvedValue([evidenceFile])
    ocrCacheMocks.ensureSharedOcrText.mockResolvedValue({
      text: "第一页正文",
      documentResult: {
        markdown: "第一页正文",
        usedOcr: true,
        complete: false,
        warnings: ["第 2 页页边界缺失"],
        missingPages: [2],
      },
      fromCache: false,
    })

    await useEvidenceBookStore.getState().startOcr("/cases/demo", { mode: "full" })

    expect(ocrCacheMocks.assertCompleteSharedOcrText).toHaveBeenCalledTimes(1)
    expect(useEvidenceBookStore.getState().phase).toBe("setup")
    expect(toastMocks.showToast).toHaveBeenCalledWith(
      expect.stringContaining("partial.pdf 处理失败"),
      "error",
    )
  })

  it("keeps the current OCR page stage in evidence progress", async () => {
    const evidenceFile = {
      absolutePath: "/cases/demo/evidence/判决书.pdf",
      relativePath: "evidence/判决书.pdf",
      name: "判决书.pdf",
      sizeBytes: 1,
    }
    let resolveOcr!: (value: {
      text: string
      documentResult: null
      fromCache: false
    }) => void
    const pendingOcr = new Promise<{
      text: string
      documentResult: null
      fromCache: false
    }>((resolve) => {
      resolveOcr = resolve
    })

    ocrCacheMocks.listOcrCandidates.mockResolvedValue([evidenceFile])
    ocrCacheMocks.ensureSharedOcrText.mockImplementation((_options) => pendingOcr)

    const pending = useEvidenceBookStore.getState().startOcr("/cases/demo")
    await vi.waitFor(() => expect(ocrCacheMocks.ensureSharedOcrText).toHaveBeenCalledTimes(1))
    const options = ocrCacheMocks.ensureSharedOcrText.mock.calls[0]?.[0]
    options.onProgress({
      requestId: "request-1",
      stage: "pdf-ocr",
      message: "正在识别 PDF 第 61-70 页...",
    })

    expect(useEvidenceBookStore.getState().ocrProgress).toMatchObject({
      currentFile: "evidence/判决书.pdf",
      detail: "正在识别 PDF 第 61-70 页...",
    })

    resolveOcr({ text: "OCR 文本", documentResult: null, fromCache: false })
    await pending
  })

  it("keeps the batch owned until cancellation cleanup and ignores an immediate restart", async () => {
    const evidenceFile = {
      absolutePath: "/cases/demo/evidence/判决书.pdf",
      relativePath: "evidence/判决书.pdf",
      name: "判决书.pdf",
      sizeBytes: 1,
    }
    ocrCacheMocks.listOcrCandidates.mockResolvedValue([evidenceFile])
    ocrCacheMocks.ensureSharedOcrText.mockImplementation(async (options) => (
      new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(new DOMException("cancelled", "AbortError")))
      })
    ))

    const pending = useEvidenceBookStore.getState().startOcr("/cases/demo")
    await vi.waitFor(() => expect(useEvidenceBookStore.getState().phase).toBe("ocr_processing"))
    useEvidenceBookStore.getState().cancelProcessing()
    await expect(useEvidenceBookStore.getState().startOcr("/cases/demo")).resolves.toBeUndefined()
    expect(ocrCacheMocks.beginSharedOcrBatch).toHaveBeenCalledTimes(1)

    await pending
    expect(ocrCacheMocks.finishSharedOcrBatch).toHaveBeenCalledTimes(1)
    expect(useEvidenceBookStore.getState().phase).toBe("setup")
  })

  it("preserves the authentication stop notice through evidence OCR abort cleanup", async () => {
    const evidenceFile = {
      absolutePath: "/cases/demo/evidence/判决书.pdf",
      relativePath: "evidence/判决书.pdf",
      name: "判决书.pdf",
      sizeBytes: 1,
    }
    ocrCacheMocks.listOcrCandidates.mockResolvedValue([evidenceFile])
    ocrCacheMocks.ensureSharedOcrText.mockImplementation(async (options) => (
      new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(new DOMException("cancelled", "AbortError")))
      })
    ))

    const pending = useEvidenceBookStore.getState().startOcr("/cases/demo")
    await vi.waitFor(() => expect(useEvidenceBookStore.getState().phase).toBe("ocr_processing"))
    stopAuthenticationRuntime("账号已切换，证据册处理已停止")
    await pending

    expect(useEvidenceBookStore.getState()).toMatchObject({
      phase: "error",
      error: "账号已切换，证据册处理已停止",
      abortController: null,
    })
  })

  it("consumes a stop notice that arrives while OCR is completing successfully", async () => {
    const evidenceFile = {
      absolutePath: "/cases/demo/evidence/判决书.pdf",
      relativePath: "evidence/判决书.pdf",
      name: "判决书.pdf",
      sizeBytes: 1,
    }
    ocrCacheMocks.listOcrCandidates.mockResolvedValue([evidenceFile])
    ocrCacheMocks.ensureSharedOcrText.mockResolvedValue({
      text: "正文",
      documentResult: null,
      fromCache: false,
    })
    bookStoreMocks.readEvidenceBook.mockImplementationOnce(async () => {
      stopAuthenticationRuntime("账号已切换，证据册处理已停止")
      return emptyBook
    })

    await useEvidenceBookStore.getState().startOcr("/cases/demo")
    expect(useEvidenceBookStore.getState().phase).not.toBe("ocr_processing")

    await useEvidenceBookStore.getState().startOcr("/cases/demo")
    expect(ocrCacheMocks.beginSharedOcrBatch).toHaveBeenCalledTimes(2)
  })

  it("blocks matching while some evidence files still lack OCR cache", async () => {
    const bookNeedingMatch: EvidenceBook = {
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
              status: "pending",
            },
          ],
          tableEntries: [],
        },
      ],
      updatedAt: "2026-04-24T00:00:00.000Z",
    }
    const evidenceFiles = [
      {
        absolutePath: "/cases/demo/evidence/付款记录.pdf",
        relativePath: "evidence/付款记录.pdf",
        name: "付款记录.pdf",
        sizeBytes: 1,
      },
      {
        absolutePath: "/cases/demo/evidence/转账截图.jpg",
        relativePath: "evidence/转账截图.jpg",
        name: "转账截图.jpg",
        sizeBytes: 1,
      },
    ]

    useEvidenceBookStore.setState({ book: bookNeedingMatch, casePath: "/cases/demo" })
    ocrCacheMocks.listOcrCandidates.mockResolvedValue(evidenceFiles)
    ocrCacheMocks.filterUncachedFiles.mockResolvedValue([evidenceFiles[1]])
    bookStoreMocks.readEvidenceBook.mockResolvedValue(bookNeedingMatch)

    await useEvidenceBookStore.getState().startMatching("/cases/demo")

    expect(ocrCacheMocks.readGlobalOcrCache).not.toHaveBeenCalled()
    expect(matchingMocks.matchProofItem).not.toHaveBeenCalled()
    expect(useEvidenceBookStore.getState()).toMatchObject({
      phase: "error",
      error: "OCR 预处理尚未完成，当前还有 1 个文件未缓存文本。（请先完成 OCR 预处理；否则证据表会匹配不完整、摘要缺失或漏掉证据文件。）",
      ocrStatus: {
        totalFiles: 2,
        cachedFiles: 1,
        uncachedFiles: 1,
      },
    })
  })

  it("stops matching without checkpointing placeholders when membership is required", async () => {
    const bookNeedingMatch: EvidenceBook = {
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
              status: "pending",
            },
          ],
          tableEntries: [],
        },
      ],
      updatedAt: "2026-04-24T00:00:00.000Z",
    }
    const evidenceFile = {
      absolutePath: "/cases/demo/evidence/付款记录.pdf",
      relativePath: "evidence/付款记录.pdf",
      name: "付款记录.pdf",
      sizeBytes: 1,
    }

    useEvidenceBookStore.setState({ book: bookNeedingMatch, casePath: "/cases/demo" })
    bookStoreMocks.readEvidenceBook.mockResolvedValue(bookNeedingMatch)
    ocrCacheMocks.listOcrCandidates.mockResolvedValue([evidenceFile])
    ocrCacheMocks.filterUncachedFiles.mockResolvedValue([])
    ocrCacheMocks.readGlobalOcrCache.mockResolvedValue("付款 OCR 文本")
    matchingMocks.matchProofItem.mockRejectedValue(
      createAppError("MEMBERSHIP_REQUIRED", "当前账号尚未开通猫头鹰会员。"),
    )

    await expect(
      useEvidenceBookStore.getState().startMatching("/cases/demo", { groupId: "group-1", force: true }),
    ).rejects.toMatchObject({
      code: "MEMBERSHIP_REQUIRED",
      title: "需要猫头鹰会员",
    })

    expect(bookStoreMocks.checkpointEvidenceMatchBatch).not.toHaveBeenCalled()
    expect(bookStoreMocks.applyPageMap).not.toHaveBeenCalled()
    expect(useEvidenceBookStore.getState()).toMatchObject({
      phase: "error",
      error: "当前账号尚未开通猫头鹰会员。（开通猫头鹰会员后即可使用 AI 能力。）",
      book: bookNeedingMatch,
    })
  })

  it("reads matching OCR text through the shared cache module", async () => {
    const bookNeedingMatch: EvidenceBook = {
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
              status: "pending",
            },
          ],
          tableEntries: [],
        },
      ],
      updatedAt: "2026-04-24T00:00:00.000Z",
    }

    useEvidenceBookStore.setState({ book: bookNeedingMatch, casePath: "/cases/demo" })
    ocrCacheMocks.listOcrCandidates.mockResolvedValue([
      {
        absolutePath: "/cases/demo/evidence/付款记录.pdf",
        relativePath: "evidence/付款记录.pdf",
        name: "付款记录.pdf",
        sizeBytes: 1,
      },
    ])
    ocrCacheMocks.filterUncachedFiles.mockResolvedValue([])
    ocrCacheMocks.readGlobalOcrCache.mockResolvedValue(null)
    bookStoreMocks.readEvidenceBook.mockResolvedValue(bookNeedingMatch)

    await useEvidenceBookStore.getState().startMatching("/cases/demo")

    expect(ocrCacheMocks.readGlobalOcrCache).toHaveBeenCalledWith(
      "/cases/demo",
      "/cases/demo/evidence/付款记录.pdf",
      { ocrModel: "glm-ocr" },
    )
    expect(fsMocks.readFile).not.toHaveBeenCalled()
    expect(matchingMocks.matchProofItem).not.toHaveBeenCalled()
    expect(useEvidenceBookStore.getState()).toMatchObject({
      phase: "error",
      error: "尚未找到可用于匹配的 OCR 文本。（请先执行 OCR 预处理后再生成证据表。）",
    })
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
    const paginatedBook: EvidenceBook = {
      ...bookWithBoundFiles,
      groups: [
        {
          ...bookWithBoundFiles.groups[0]!,
          tableEntries: [
            {
              ...bookWithBoundFiles.groups[0]!.tableEntries[0]!,
              pageNumbers: "1-3",
            },
          ],
        },
      ],
    }

    useEvidenceBookStore.setState({
      book: bookWithBoundFiles,
      pageOrder: null,
    })
    ocrCacheMocks.listOcrCandidates.mockResolvedValue([
      {
        absolutePath: "/cases/demo/evidence/付款记录.pdf",
        relativePath: "evidence/付款记录.pdf",
        name: "付款记录.pdf",
        sizeBytes: 1,
      },
      {
        absolutePath: "/cases/demo/evidence/未绑定材料.jpg",
        relativePath: "evidence/未绑定材料.jpg",
        name: "未绑定材料.jpg",
        sizeBytes: 1,
      },
    ])
    paginationMocks.analyzeEvidenceSources.mockReturnValue({
      boundPaths: ["evidence/付款记录.pdf"],
      availablePaths: ["evidence/付款记录.pdf", "evidence/未绑定材料.jpg"],
      printablePaths: ["evidence/付款记录.pdf"],
      missingPaths: [],
      unsupportedPaths: [],
      invalidPaths: [],
    })
    paginationMocks.collectEvidencePathsFromBook.mockReturnValue(["evidence/付款记录.pdf"])
    paginationMocks.mergeManualPageOrder.mockReturnValue(["evidence/付款记录.pdf"])
    paginationMocks.buildEvidencePagination.mockReturnValue(paginationResult)
    documentMocks.getPdfPageCount.mockResolvedValue(3)
    bookStoreMocks.readEvidenceBook.mockResolvedValue(paginatedBook)

    const result = await useEvidenceBookStore.getState().computePageNumbers("/cases/demo", { silent: true })

    expect(paginationMocks.analyzeEvidenceSources).toHaveBeenCalledWith(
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
    expect(result).toEqual(paginatedBook)
    expect(useEvidenceBookStore.getState().book).toEqual(paginatedBook)
  })

  it("preserves evidence subdirectories when binding a file", async () => {
    useEvidenceBookStore.setState({
      book: bookWithBoundFiles,
      bindingTargetEntry: { groupId: "group-1", entryId: "entry-1" },
    })
    paginationMocks.normalizeEvidencePathForOrdering.mockImplementation((filePath: string) => filePath)
    bookStoreMocks.updateTableEntry.mockResolvedValue({
      ...bookWithBoundFiles.groups[0]!.tableEntries[0]!,
      filePaths: [
        "evidence/付款记录.pdf",
        "evidence/ocr-images/08-催告函.docx.pdf",
      ],
    })
    bookStoreMocks.readEvidenceBook.mockResolvedValue(bookWithBoundFiles)
    bookStoreMocks.readPageMap.mockResolvedValue({})
    bookStoreMocks.readPageCountMap.mockResolvedValue({})
    paginationMocks.collectEvidencePathsFromBook.mockReturnValue([
      "evidence/付款记录.pdf",
      "evidence/ocr-images/08-催告函.docx.pdf",
    ])

    await useEvidenceBookStore.getState().bindEvidenceFileToTarget(
      "/cases/demo",
      "/cases/demo/evidence/ocr-images/08-催告函.docx.pdf",
    )

    expect(bookStoreMocks.updateTableEntry).toHaveBeenCalledWith(
      "/cases/demo",
      "group-1",
      "entry-1",
      expect.objectContaining({
        filePaths: [
          "evidence/付款记录.pdf",
          "evidence/ocr-images/08-催告函.docx.pdf",
        ],
      }),
    )
  })

  it("rejects binding an absolute file outside the current case", async () => {
    useEvidenceBookStore.setState({
      book: bookWithBoundFiles,
      bindingTargetEntry: { groupId: "group-1", entryId: "entry-1" },
    })

    await expect(
      useEvidenceBookStore.getState().bindEvidenceFileToTarget(
        "/cases/demo",
        "/cases/other/evidence/同名付款记录.pdf",
      ),
    ).rejects.toThrow("无法识别选中的证据文件")

    expect(bookStoreMocks.updateTableEntry).not.toHaveBeenCalled()
  })

  it("does not rewrite page maps for single-file manual page overrides", async () => {
    const bookWithAutoPageNumber: EvidenceBook = {
      ...bookWithBoundFiles,
      groups: [
        {
          ...bookWithBoundFiles.groups[0]!,
          tableEntries: [
            {
              ...bookWithBoundFiles.groups[0]!.tableEntries[0]!,
              name: "二审裁定",
              filePaths: ["evidence/二审裁定.pdf"],
              pageNumbers: "46",
            },
          ],
        },
      ],
    }
    const updatedEntry = {
      ...bookWithAutoPageNumber.groups[0]!.tableEntries[0]!,
      manualPageNumbers: "47",
    }
    const nextBook: EvidenceBook = {
      ...bookWithAutoPageNumber,
      groups: [
        {
          ...bookWithAutoPageNumber.groups[0]!,
          tableEntries: [updatedEntry],
        },
      ],
    }

    useEvidenceBookStore.setState({ book: bookWithAutoPageNumber })
    bookStoreMocks.updateTableEntry.mockResolvedValue(updatedEntry)
    bookStoreMocks.readEvidenceBook.mockResolvedValue(nextBook)

    await useEvidenceBookStore.getState().updateTableEntry("/cases/demo", "group-1", "entry-1", {
      manualPageNumbers: "47",
    })

    expect(bookStoreMocks.readPageMap).not.toHaveBeenCalled()
    expect(bookStoreMocks.writePageMap).not.toHaveBeenCalled()
    expect(bookStoreMocks.writePageCountMap).not.toHaveBeenCalled()
    expect(bookStoreMocks.applyPageMap).not.toHaveBeenCalled()
  })

  it("keeps manual page text on multi-file entries without reverse-writing page maps", async () => {
    const bookWithMultiFileEntry: EvidenceBook = {
      ...bookWithBoundFiles,
      groups: [
        {
          ...bookWithBoundFiles.groups[0]!,
          tableEntries: [
            {
              ...bookWithBoundFiles.groups[0]!.tableEntries[0]!,
              filePaths: ["evidence/合同1.jpg", "evidence/合同2.jpg"],
              pageNumbers: "28-29",
            },
          ],
        },
      ],
    }
    const updatedEntry = {
      ...bookWithMultiFileEntry.groups[0]!.tableEntries[0]!,
      manualPageNumbers: "30-31",
    }
    const nextBook: EvidenceBook = {
      ...bookWithMultiFileEntry,
      groups: [
        {
          ...bookWithMultiFileEntry.groups[0]!,
          tableEntries: [updatedEntry],
        },
      ],
    }

    useEvidenceBookStore.setState({ book: bookWithMultiFileEntry })
    bookStoreMocks.updateTableEntry.mockResolvedValue(updatedEntry)
    bookStoreMocks.readEvidenceBook.mockResolvedValue(nextBook)

    await useEvidenceBookStore.getState().updateTableEntry("/cases/demo", "group-1", "entry-1", {
      manualPageNumbers: "30-31",
    })

    expect(bookStoreMocks.readPageMap).not.toHaveBeenCalled()
    expect(bookStoreMocks.writePageMap).not.toHaveBeenCalled()
    expect(bookStoreMocks.writePageCountMap).not.toHaveBeenCalled()
    expect(bookStoreMocks.applyPageMap).not.toHaveBeenCalled()
  })

  it("does not seed newly bound files from manual page text", async () => {
    const bookBeforeBinding: EvidenceBook = {
      ...bookWithBoundFiles,
      groups: [
        {
          ...bookWithBoundFiles.groups[0]!,
          tableEntries: [
            {
              ...bookWithBoundFiles.groups[0]!.tableEntries[0]!,
              filePaths: ["evidence/付款记录1.jpg"],
              pageNumbers: "16",
              manualPageNumbers: "47",
            },
          ],
        },
      ],
    }
    const updatedEntry = {
      ...bookBeforeBinding.groups[0]!.tableEntries[0]!,
      filePaths: ["evidence/付款记录1.jpg", "evidence/付款记录2.jpg"],
      manualPageNumbers: "47",
    }
    const nextBook: EvidenceBook = {
      ...bookBeforeBinding,
      groups: [
        {
          ...bookBeforeBinding.groups[0]!,
          tableEntries: [updatedEntry],
        },
      ],
    }

    useEvidenceBookStore.setState({ book: bookBeforeBinding })
    bookStoreMocks.updateTableEntry.mockResolvedValue(updatedEntry)
    bookStoreMocks.readEvidenceBook.mockResolvedValue(nextBook)
    bookStoreMocks.readPageMap.mockResolvedValue({
      "evidence/付款记录1.jpg": 16,
    })
    bookStoreMocks.readPageCountMap.mockResolvedValue({
      "evidence/付款记录1.jpg": 1,
    })

    await useEvidenceBookStore.getState().updateTableEntry("/cases/demo", "group-1", "entry-1", {
      filePaths: updatedEntry.filePaths,
    })

    expect(bookStoreMocks.writePageMap).toHaveBeenCalledWith("/cases/demo", {
      "evidence/付款记录1.jpg": 16,
    })
    expect(bookStoreMocks.writePageCountMap).toHaveBeenCalledWith("/cases/demo", {
      "evidence/付款记录1.jpg": 1,
    })
    expect(bookStoreMocks.applyPageMap).toHaveBeenCalledWith("/cases/demo")
  })

  it("keeps page maps when another evidence entry still references the unbound file", async () => {
    const sharedPath = "evidence/共享证据.pdf"
    const bookWithSharedReference: EvidenceBook = {
      ...bookWithBoundFiles,
      groups: [
        {
          ...bookWithBoundFiles.groups[0]!,
          tableEntries: [
            {
              ...bookWithBoundFiles.groups[0]!.tableEntries[0]!,
              id: "entry-1",
              filePaths: [sharedPath],
            },
            {
              ...bookWithBoundFiles.groups[0]!.tableEntries[0]!,
              id: "entry-2",
              number: "1.2",
              filePaths: [sharedPath],
            },
          ],
        },
      ],
    }
    const updatedEntry = {
      ...bookWithSharedReference.groups[0]!.tableEntries[0]!,
      filePaths: [],
    }
    const latestBook: EvidenceBook = {
      ...bookWithSharedReference,
      groups: [
        {
          ...bookWithSharedReference.groups[0]!,
          tableEntries: [updatedEntry, bookWithSharedReference.groups[0]!.tableEntries[1]!],
        },
      ],
    }

    useEvidenceBookStore.setState({ book: bookWithSharedReference })
    bookStoreMocks.updateTableEntry.mockResolvedValue(updatedEntry)
    bookStoreMocks.readEvidenceBook.mockResolvedValue(latestBook)
    bookStoreMocks.readPageMap.mockResolvedValue({ [sharedPath]: 16 })
    bookStoreMocks.readPageCountMap.mockResolvedValue({ [sharedPath]: 2 })
    paginationMocks.collectEvidencePathsFromBook.mockReturnValue([sharedPath])

    await useEvidenceBookStore.getState().updateTableEntry(
      "/cases/demo",
      "group-1",
      "entry-1",
      { filePaths: [] },
    )

    expect(bookStoreMocks.writePageMap).toHaveBeenCalledWith(
      "/cases/demo",
      { [sharedPath]: 16 },
    )
    expect(bookStoreMocks.writePageCountMap).toHaveBeenCalledWith(
      "/cases/demo",
      { [sharedPath]: 2 },
    )
  })
})
