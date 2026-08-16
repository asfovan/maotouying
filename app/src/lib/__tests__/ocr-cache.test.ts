import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  deleteFile: vi.fn(),
  fileExists: vi.fn(),
  pathExists: vi.fn(),
  preprocessFile: vi.fn(),
  readDocumentAsMarkdown: vi.fn(),
  ftsIndexFile: vi.fn(),
  getFileFingerprint: vi.fn(),
  listDirectory: vi.fn(),
  readOcrCacheText: vi.fn(),
  writeOcrCacheText: vi.fn(),
  filterUncachedOcrFiles: vi.fn(),
  listOcrCacheEntries: vi.fn(),
  scanOcrDirectoryStats: vi.fn(),
  bumpDataVersion: vi.fn(),
}))

vi.mock("@/commands/documents", () => ({
  readDocumentAsMarkdown: mocks.readDocumentAsMarkdown,
}))

vi.mock("@/commands/fts", () => ({
  ftsIndexFile: mocks.ftsIndexFile,
}))

vi.mock("@/commands/ocr", () => ({
  readOcrCacheText: mocks.readOcrCacheText,
  writeOcrCacheText: mocks.writeOcrCacheText,
  filterUncachedOcrFiles: mocks.filterUncachedOcrFiles,
  listOcrCacheEntries: mocks.listOcrCacheEntries,
  scanOcrDirectoryStats: mocks.scanOcrDirectoryStats,
}))

vi.mock("@/commands/fs", () => ({
  deleteFile: mocks.deleteFile,
  fileExists: mocks.fileExists,
  pathExists: mocks.pathExists,
  getFileFingerprint: mocks.getFileFingerprint,
  listDirectory: mocks.listDirectory,
  preprocessFile: mocks.preprocessFile,
}))

vi.mock("@/stores/app-store", () => ({
  useAppStore: {
    getState: () => ({
      bumpDataVersion: mocks.bumpDataVersion,
    }),
  },
}))

import {
  beginSharedOcrBackgroundRead,
  beginSharedOcrBatch,
  clearGlobalOcrCacheForDirectory,
  countGlobalOcrCacheEntriesForDirectory,
  deleteGlobalOcrCache,
  ensureSharedOcrText,
  finishSharedOcrBatch,
  finishSharedOcrBackgroundRead,
  getActiveSharedOcrBackgroundReads,
  getGlobalOcrCacheClearSummaryForDirectory,
  getOcrTargetStats,
  isOcrSupportedFile,
  readGlobalOcrCache,
  resetSharedOcrRuntimeForTests,
  runOcrCache,
  runOcrCacheForTarget,
} from "@/lib/ocr-cache"

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

describe("ocr-cache shared coordination", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetSharedOcrRuntimeForTests()
    mocks.readOcrCacheText.mockResolvedValue(null)
    mocks.deleteFile.mockResolvedValue(undefined)
    mocks.fileExists.mockResolvedValue(true)
    mocks.pathExists.mockResolvedValue(true)
    mocks.writeOcrCacheText.mockResolvedValue(undefined)
    mocks.filterUncachedOcrFiles.mockImplementation(async (_casePath, files: Array<{ absolutePath: string }>) => (
      files.map((file) => file.absolutePath)
    ))
    mocks.listOcrCacheEntries.mockResolvedValue([])
    mocks.scanOcrDirectoryStats.mockResolvedValue({
      totalFiles: 0,
      incrementalFiles: 0,
      cachedFiles: 0,
      staleCacheFiles: 0,
      durationMs: 0,
    })
    mocks.ftsIndexFile.mockResolvedValue(undefined)
    mocks.preprocessFile.mockResolvedValue("native text")
    mocks.listDirectory.mockResolvedValue([])
    mocks.getFileFingerprint.mockResolvedValue({
      sizeBytes: 8,
      modifiedNs: "1234567890",
      sha256: "b".repeat(64),
    })
  })

  it("deduplicates concurrent OCR reads for the same file and persists artifacts once", async () => {
    mocks.readDocumentAsMarkdown.mockResolvedValue({
      markdown: "OCR text",
      usedOcr: true,
      complete: true,
      warnings: [],
    })

    const first = ensureSharedOcrText({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/materials/contract.pdf",
      ocrConfig: {
        engine: "glm",
        apiUrl: "https://example.com/ocr",
        apiKey: "key",
        model: "glm-ocr",
      },
      owner: "assistant",
      bumpDataVersion: true,
    })
    const second = ensureSharedOcrText({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/materials/contract.pdf",
      ocrConfig: {
        engine: "glm",
        apiUrl: "https://example.com/ocr",
        apiKey: "key",
        model: "glm-ocr",
      },
      owner: "timeline",
      bumpDataVersion: true,
    })

    await expect(Promise.all([first, second])).resolves.toEqual([
      expect.objectContaining({ text: "OCR text", fromCache: false }),
      expect.objectContaining({ text: "OCR text", fromCache: false }),
    ])
    expect(mocks.readDocumentAsMarkdown).toHaveBeenCalledTimes(1)
    expect(mocks.writeOcrCacheText).toHaveBeenCalledTimes(1)
    expect(mocks.ftsIndexFile).toHaveBeenCalledTimes(1)
    expect(mocks.bumpDataVersion).toHaveBeenCalledTimes(1)
  })

  it("lets a joiner abort its own wait without cancelling the shared OCR run", async () => {
    const shared = deferred<{
      markdown: string
      usedOcr: boolean
      complete: boolean
      warnings: string[]
    }>()
    mocks.readDocumentAsMarkdown.mockReturnValue(shared.promise)
    const firstController = new AbortController()
    const joinerController = new AbortController()

    const first = ensureSharedOcrText({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/materials/contract.pdf",
      ocrConfig: { engine: "glm", apiUrl: "https://example.com", apiKey: "key", model: "glm-ocr" },
      owner: "assistant",
      signal: firstController.signal,
    })
    await vi.waitFor(() => expect(mocks.readDocumentAsMarkdown).toHaveBeenCalledTimes(1))
    const joiner = ensureSharedOcrText({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/materials/contract.pdf",
      ocrConfig: { engine: "glm", apiUrl: "https://example.com", apiKey: "key", model: "glm-ocr" },
      owner: "timeline",
      signal: joinerController.signal,
    })

    joinerController.abort()
    await expect(joiner).rejects.toThrow("OCR cancelled")
    expect(firstController.signal.aborted).toBe(false)

    shared.resolve({ markdown: "OCR text", usedOcr: true, complete: true, warnings: [] })
    await expect(first).resolves.toEqual(expect.objectContaining({ text: "OCR text" }))
  })

  it("does not reuse a non-force pending read for a force run", async () => {
    const firstRun = deferred<{
      markdown: string
      usedOcr: boolean
      complete: boolean
      warnings: string[]
    }>()
    mocks.readDocumentAsMarkdown
      .mockReturnValueOnce(firstRun.promise)
      .mockResolvedValueOnce({ markdown: "forced text", usedOcr: true, complete: true, warnings: [] })

    const first = ensureSharedOcrText({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/materials/contract.pdf",
      ocrConfig: { engine: "glm", apiUrl: "https://example.com", apiKey: "key", model: "glm-ocr" },
      owner: "assistant",
    })
    await vi.waitFor(() => expect(mocks.readDocumentAsMarkdown).toHaveBeenCalledTimes(1))

    await expect(ensureSharedOcrText({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/materials/contract.pdf",
      ocrConfig: { engine: "glm", apiUrl: "https://example.com", apiKey: "key", model: "glm-ocr" },
      owner: "ocr-cache",
      force: true,
    })).resolves.toEqual(expect.objectContaining({ text: "forced text" }))
    expect(mocks.readDocumentAsMarkdown).toHaveBeenCalledTimes(2)

    firstRun.resolve({ markdown: "first text", usedOcr: true, complete: true, warnings: [] })
    await first
  })

  it("records another callers abort as a file failure and continues the batch", async () => {
    const ownerController = new AbortController()
    mocks.listDirectory.mockResolvedValue([
      { path: "/cases/demo/materials/a.pdf", name: "a.pdf", is_dir: false, size: 10 },
      { path: "/cases/demo/materials/b.pdf", name: "b.pdf", is_dir: false, size: 10 },
    ])
    mocks.readDocumentAsMarkdown
      .mockImplementationOnce(async (_path, _config, options) => (
        new Promise((_resolve, reject) => {
          options.signal.addEventListener("abort", () => reject(new DOMException("cancelled", "AbortError")))
        })
      ))
      .mockResolvedValueOnce({ markdown: "second text", usedOcr: true, complete: true, warnings: [] })

    const owner = ensureSharedOcrText({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/materials/a.pdf",
      ocrConfig: { engine: "glm", apiUrl: "https://example.com", apiKey: "key", model: "glm-ocr" },
      owner: "assistant",
      signal: ownerController.signal,
    })
    await vi.waitFor(() => expect(mocks.readDocumentAsMarkdown).toHaveBeenCalledTimes(1))

    const progress = vi.fn()
    const batch = runOcrCache(
      "/cases/demo",
      "/cases/demo/materials",
      { engine: "glm", apiUrl: "https://example.com", apiKey: "key", model: "glm-ocr" },
      { mode: "incremental", onProgress: progress },
    )
    await vi.waitFor(() => expect(progress).toHaveBeenCalledWith(expect.objectContaining({
      currentFile: "materials/a.pdf",
      detail: "正在读取文件并检查正文缓存...",
    })))
    await new Promise((resolve) => globalThis.setTimeout(resolve, 10))
    ownerController.abort()

    await expect(owner).rejects.toThrow()
    await expect(batch).resolves.toEqual({
      succeededCount: 1,
      failures: [{
        filePath: "materials/a.pdf",
        fileName: "a.pdf",
        message: "共享 OCR 读取被其他任务取消，可重试。",
      }],
    })
  })

  it("passes abort signal to document OCR reads", async () => {
    const controller = new AbortController()
    mocks.readDocumentAsMarkdown.mockResolvedValue({
      markdown: "OCR text",
      usedOcr: true,
      complete: true,
      warnings: [],
    })

    await ensureSharedOcrText({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/materials/contract.pdf",
      ocrConfig: {
        engine: "glm",
        apiUrl: "https://example.com/ocr",
        apiKey: "key",
        model: "glm-ocr",
      },
      owner: "assistant",
      signal: controller.signal,
    })

    expect(mocks.readDocumentAsMarkdown).toHaveBeenCalledWith(
      "/cases/demo/materials/contract.pdf",
      {
        engine: "glm",
        apiUrl: "https://example.com/ocr",
        apiKey: "key",
        model: "glm-ocr",
      },
      expect.objectContaining({
        signal: controller.signal,
      }),
    )
  })

  it("forwards document OCR stage messages through batch progress", async () => {
    const progress: Array<{ detail?: string; currentFile: string }> = []
    mocks.listDirectory.mockResolvedValue([{
      path: "/cases/demo/materials/scan.pdf",
      name: "scan.pdf",
      is_dir: false,
      size: 10,
    }])
    mocks.readDocumentAsMarkdown.mockImplementation(async (_path, _config, options) => {
      options.onProgress?.({
        requestId: "request-1",
        stage: "pdf-ocr",
        message: "正在识别 PDF 第 61-70 页...",
      })
      return {
        markdown: "OCR text",
        usedOcr: true,
        complete: true,
        warnings: [],
      }
    })

    await runOcrCache(
      "/cases/demo",
      "/cases/demo/materials",
      {
        engine: "glm",
        apiUrl: "https://example.com/ocr",
        apiKey: "key",
        model: "glm-ocr",
      },
      {
        mode: "full",
        onProgress: (next) => progress.push(next),
      },
    )

    expect(progress).toContainEqual(expect.objectContaining({
      currentFile: "materials/scan.pdf",
      detail: "正在识别 PDF 第 61-70 页...",
    }))
  })

  it("calculates cache status for one selected file without scanning its parent directory", async () => {
    mocks.filterUncachedOcrFiles.mockResolvedValueOnce([])

    await expect(getOcrTargetStats(
      { kind: "file", path: "/cases/demo/materials/scan.pdf" },
      "/cases/demo",
      { engine: "glm", apiUrl: "https://example.com", apiKey: "key", model: "glm-ocr" },
    )).resolves.toEqual(expect.objectContaining({
      totalFiles: 1,
      cachedFiles: 1,
      incrementalFiles: 0,
      staleCacheFiles: 0,
    }))

    expect(mocks.listDirectory).not.toHaveBeenCalled()
    expect(mocks.filterUncachedOcrFiles).toHaveBeenCalledWith(
      "/cases/demo",
      [{ absolutePath: "/cases/demo/materials/scan.pdf", relativePath: "materials/scan.pdf", name: "scan.pdf", sizeBytes: 0 }],
      expect.any(Object),
    )
  })

  it("runs OCR only for the selected file target", async () => {
    mocks.readDocumentAsMarkdown.mockResolvedValue({
      markdown: "OCR text",
      usedOcr: true,
      complete: true,
      warnings: [],
    })
    const progress = vi.fn()

    await expect(runOcrCacheForTarget(
      "/cases/demo",
      { kind: "file", path: "/cases/demo/materials/scan.pdf" },
      { engine: "glm", apiUrl: "https://example.com", apiKey: "key", model: "glm-ocr" },
      { mode: "full", onProgress: progress },
    )).resolves.toEqual({ succeededCount: 1, failures: [] })

    expect(mocks.listDirectory).not.toHaveBeenCalled()
    expect(mocks.readDocumentAsMarkdown).toHaveBeenCalledWith(
      "/cases/demo/materials/scan.pdf",
      expect.any(Object),
      expect.any(Object),
    )
    expect(progress).toHaveBeenCalledWith(expect.objectContaining({
      total: 1,
      currentFile: "materials/scan.pdf",
    }))
  })

  it("excludes drafts, exports and notes from a case-root OCR run", async () => {
    mocks.listDirectory.mockResolvedValue([
      { path: "/cases/demo/materials/allowed.pdf", name: "allowed.pdf", is_dir: false, size: 10 },
      { path: "/cases/demo/custom/also-allowed.png", name: "also-allowed.png", is_dir: false, size: 10 },
      { path: "/cases/demo/drafts/skip.pdf", name: "skip.pdf", is_dir: false, size: 10 },
      { path: "/cases/demo/exports/skip.jpg", name: "skip.jpg", is_dir: false, size: 10 },
      { path: "/cases/demo/notes/skip.docx", name: "skip.docx", is_dir: false, size: 10 },
    ])
    mocks.readDocumentAsMarkdown.mockResolvedValue({
      markdown: "OCR text",
      usedOcr: true,
      complete: true,
      warnings: [],
    })

    await expect(runOcrCache(
      "/cases/demo",
      "/cases/demo",
      { engine: "glm", apiUrl: "https://example.com", apiKey: "key", model: "glm-ocr" },
      { mode: "full", onProgress: vi.fn() },
    )).resolves.toEqual({ succeededCount: 2, failures: [] })

    expect(mocks.readDocumentAsMarkdown).toHaveBeenCalledTimes(2)
    expect(mocks.readDocumentAsMarkdown).toHaveBeenCalledWith(
      "/cases/demo/materials/allowed.pdf",
      expect.any(Object),
      expect.any(Object),
    )
    expect(mocks.readDocumentAsMarkdown).toHaveBeenCalledWith(
      "/cases/demo/custom/also-allowed.png",
      expect.any(Object),
      expect.any(Object),
    )
    expect(mocks.readDocumentAsMarkdown).not.toHaveBeenCalledWith(
      expect.stringMatching(/\/(drafts|exports|notes)\//),
      expect.anything(),
      expect.anything(),
    )
  })

  it("uses filtered case-root statistics instead of the unfiltered directory scanner", async () => {
    mocks.listDirectory.mockResolvedValue([
      { path: "/cases/demo/materials/allowed.pdf", name: "allowed.pdf", is_dir: false, size: 10 },
      { path: "/cases/demo/custom/also-allowed.docx", name: "also-allowed.docx", is_dir: false, size: 10 },
      { path: "/cases/demo/drafts/skip.pdf", name: "skip.pdf", is_dir: false, size: 10 },
      { path: "/cases/demo/exports/skip.jpg", name: "skip.jpg", is_dir: false, size: 10 },
      { path: "/cases/demo/notes/skip.png", name: "skip.png", is_dir: false, size: 10 },
    ])
    mocks.filterUncachedOcrFiles.mockResolvedValue(["/cases/demo/custom/also-allowed.docx"])

    await expect(getOcrTargetStats(
      { kind: "directory", path: "/cases/demo" },
      "/cases/demo",
      { engine: "glm", apiUrl: "https://example.com", apiKey: "key", model: "glm-ocr" },
    )).resolves.toEqual(expect.objectContaining({
      totalFiles: 2,
      cachedFiles: 1,
      incrementalFiles: 1,
      staleCacheFiles: 0,
    }))

    expect(mocks.scanOcrDirectoryStats).not.toHaveBeenCalled()
    expect(mocks.filterUncachedOcrFiles).toHaveBeenCalledWith(
      "/cases/demo",
      expect.arrayContaining([
        expect.objectContaining({ absolutePath: "/cases/demo/materials/allowed.pdf" }),
        expect.objectContaining({ absolutePath: "/cases/demo/custom/also-allowed.docx" }),
      ]),
      expect.any(Object),
    )
  })

  it("does not process an excluded single-file target", async () => {
    await expect(runOcrCacheForTarget(
      "/cases/demo",
      { kind: "file", path: "/cases/demo/notes/skip.pdf" },
      { engine: "glm", apiUrl: "https://example.com", apiKey: "key", model: "glm-ocr" },
      { mode: "full", onProgress: vi.fn() },
    )).resolves.toEqual({ succeededCount: 0, failures: [] })

    expect(mocks.fileExists).not.toHaveBeenCalled()
    expect(mocks.readDocumentAsMarkdown).not.toHaveBeenCalled()
  })

  it("records partial full-document OCR as a batch failure instead of success", async () => {
    mocks.listDirectory.mockResolvedValue([{
      path: "/cases/demo/materials/partial.pdf",
      name: "partial.pdf",
      is_dir: false,
      size: 10,
    }])
    mocks.readDocumentAsMarkdown.mockResolvedValue({
      markdown: "## 第 1 页\n\n正文",
      usedOcr: true,
      complete: false,
      warnings: ["第 2 页页边界缺失"],
      missingPages: [2],
    })

    await expect(runOcrCache(
      "/cases/demo",
      "/cases/demo/materials",
      { engine: "glm", apiUrl: "https://example.com", apiKey: "key", model: "glm-ocr" },
      { mode: "full", onProgress: vi.fn() },
    )).resolves.toEqual({
      succeededCount: 0,
      failures: [expect.objectContaining({
        fileName: "partial.pdf",
        message: expect.stringContaining("第 2 页"),
      })],
    })
  })

  it("stops waiting for a slow fingerprint as soon as OCR is cancelled", async () => {
    const controller = new AbortController()
    let resolveFingerprint!: (value: {
      sizeBytes: number
      modifiedNs: string
      sha256: string
    }) => void
    const fingerprint = new Promise<{
      sizeBytes: number
      modifiedNs: string
      sha256: string
    }>((resolve) => {
      resolveFingerprint = resolve
    })
    mocks.getFileFingerprint.mockReturnValueOnce(fingerprint)

    const pending = ensureSharedOcrText({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/materials/contract.pdf",
      ocrConfig: {
        engine: "glm",
        apiUrl: "https://example.com/ocr",
        apiKey: "key",
        model: "glm-ocr",
      },
      owner: "assistant",
      signal: controller.signal,
    })

    await vi.waitFor(() => expect(mocks.getFileFingerprint).toHaveBeenCalledTimes(1))
    controller.abort()

    await expect(pending).rejects.toThrow("OCR cancelled")
    expect(mocks.readDocumentAsMarkdown).not.toHaveBeenCalled()

    resolveFingerprint({
      sizeBytes: 8,
      modifiedNs: "1234567890",
      sha256: "b".repeat(64),
    })
  })

  it("records the actual OCR backend in cache metadata", async () => {
    mocks.readDocumentAsMarkdown.mockResolvedValue({
      markdown: "百度 OCR text",
      usedOcr: true,
      complete: true,
      warnings: [],
      ocrBackends: ["baidu:document_parse"],
    })

    await ensureSharedOcrText({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/materials/contract.pdf",
      ocrConfig: {
        baidu: {
          engine: "baidu",
          apiKey: "ak",
          secretKey: "sk",
          mode: "document_parse",
        },
        acceptedBackends: ["glm:glm-ocr", "baidu:document_parse"],
      },
      owner: "assistant",
    })

    expect(mocks.writeOcrCacheText).toHaveBeenCalledWith(expect.objectContaining({
      extractorKind: "ocr",
      ocrBackends: ["baidu:document_parse"],
    }))
  })

  it("does not persist OCR results after abort", async () => {
    const controller = new AbortController()
    mocks.readDocumentAsMarkdown.mockImplementationOnce(async () => {
      controller.abort()
      return {
        markdown: "OCR text",
        usedOcr: true,
        complete: true,
        warnings: [],
      }
    })

    await expect(
      ensureSharedOcrText({
        casePath: "/cases/demo",
        absoluteFilePath: "/cases/demo/materials/contract.pdf",
        ocrConfig: {
          engine: "glm",
          apiUrl: "https://example.com/ocr",
          apiKey: "key",
          model: "glm-ocr",
        },
        owner: "assistant",
        signal: controller.signal,
      }),
    ).rejects.toThrow("OCR cancelled")

    expect(mocks.writeOcrCacheText).not.toHaveBeenCalled()
    expect(mocks.ftsIndexFile).not.toHaveBeenCalled()
  })

  it("returns incomplete paged PDF text without persisting a final cache", async () => {
    mocks.readDocumentAsMarkdown.mockResolvedValue({
      markdown: "## 第 1 页\n\n正文\n\n## 第 2 页\n\n（本页尚未提取正文，需要 OCR 或重试。）",
      usedOcr: true,
      complete: false,
      warnings: ["仍有 1 页未完成正文提取：2"],
    })

    await expect(
      ensureSharedOcrText({
        casePath: "/cases/demo",
        absoluteFilePath: "/cases/demo/materials/contract.pdf",
        ocrConfig: {
          engine: "glm",
          apiUrl: "https://example.com/ocr",
          apiKey: "key",
          model: "glm-ocr",
        },
        owner: "assistant",
      }),
    ).resolves.toEqual(expect.objectContaining({
      text: expect.stringContaining("## 第 1 页"),
      fromCache: false,
      documentResult: expect.objectContaining({ complete: false }),
    }))

    expect(mocks.writeOcrCacheText).not.toHaveBeenCalled()
    expect(mocks.ftsIndexFile).not.toHaveBeenCalled()
    expect(mocks.bumpDataVersion).not.toHaveBeenCalled()
  })

  it("uses native preprocess for DOCX instead of forcing OCR", async () => {
    await expect(
      ensureSharedOcrText({
        casePath: "/cases/demo",
        absoluteFilePath: "/cases/demo/materials/contract.docx",
        owner: "assistant",
        preferOcr: true,
        bumpDataVersion: true,
      }),
    ).resolves.toEqual({
      text: "native text",
      documentResult: null,
      fromCache: false,
    })

    expect(mocks.preprocessFile).toHaveBeenCalledWith("/cases/demo/materials/contract.docx")
    expect(mocks.readDocumentAsMarkdown).not.toHaveBeenCalled()
    expect(mocks.writeOcrCacheText).toHaveBeenCalledTimes(1)
  })

  it("no longer treats XLSX as an OCR batch candidate", () => {
    expect(isOcrSupportedFile("/cases/demo/materials/table.xlsx")).toBe(false)
    expect(isOcrSupportedFile("/cases/demo/materials/contract.docx")).toBe(true)
  })

  it("keeps image files on the OCR-only path when no config is available", async () => {
    await expect(
      ensureSharedOcrText({
        casePath: "/cases/demo",
        absoluteFilePath: "/cases/demo/evidence/photo.jpg",
        owner: "assistant",
        preferOcr: true,
      }),
    ).rejects.toThrow("当前未启用 OCR")

    expect(mocks.preprocessFile).not.toHaveBeenCalled()
    expect(mocks.readDocumentAsMarkdown).not.toHaveBeenCalled()
  })

  it("delegates strict cache validation and backend expectations to the Rust IPC", async () => {
    mocks.readOcrCacheText.mockResolvedValue("baidu cache")
    await expect(readGlobalOcrCache(
      "/cases/demo",
      "/cases/demo/materials/contract.pdf",
      { ocrBackends: ["glm:glm-ocr", "baidu:document_parse"] },
    )).resolves.toBe("baidu cache")
    expect(mocks.readOcrCacheText).toHaveBeenCalledWith(
      "/cases/demo",
      "/cases/demo/materials/contract.pdf",
      { ocrBackends: ["glm:glm-ocr", "baidu:document_parse"] },
    )
  })

  it("blocks a second batch OCR run in the same case", () => {
    const activeBatch = beginSharedOcrBatch("/cases/demo", "ocr-cache", "materials/")

    expect(() => beginSharedOcrBatch("/cases/demo", "evidence-book", "evidence/")).toThrow(
      "当前正在执行OCR 文档预处理（materials/）。请等待完成或先取消，再从证据册 OCR发起 OCR。",
    )

    finishSharedOcrBatch(activeBatch)
  })

  it("blocks unrelated single-file OCR while a batch run is active", async () => {
    const activeBatch = beginSharedOcrBatch("/cases/demo", "ocr-cache", "materials/")

    await expect(
      ensureSharedOcrText({
        casePath: "/cases/demo",
        absoluteFilePath: "/cases/demo/evidence/photo.jpg",
        ocrConfig: {
          engine: "glm",
          apiUrl: "https://example.com/ocr",
          apiKey: "key",
          model: "glm-ocr",
        },
        owner: "assistant",
      }),
    ).rejects.toThrow("当前正在执行OCR 文档预处理（materials/）。")

    expect(mocks.readDocumentAsMarkdown).not.toHaveBeenCalled()
    finishSharedOcrBatch(activeBatch)
  })

  it("registers assistant reads without joining the exclusive batch mutex", async () => {
    mocks.readDocumentAsMarkdown.mockResolvedValue({
      markdown: "聊天读取正文",
      usedOcr: true,
      complete: true,
      warnings: [],
    })
    const backgroundRead = beginSharedOcrBackgroundRead("/cases/demo", "contract.pdf")
    const activeBatch = beginSharedOcrBatch("/cases/demo", "ocr-cache", "materials/")

    await expect(ensureSharedOcrText({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/evidence/contract.pdf",
      ocrConfig: {
        engine: "glm",
        apiUrl: "https://example.com/ocr",
        apiKey: "key",
        model: "glm-ocr",
      },
      owner: "assistant",
      backgroundRead,
    })).resolves.toEqual(expect.objectContaining({ text: "聊天读取正文" }))

    expect(getActiveSharedOcrBackgroundReads("/cases/demo")).toEqual([backgroundRead])
    expect(() => beginSharedOcrBatch("/cases/demo", "evidence-book", "evidence/")).toThrow(
      "当前正在执行OCR 文档预处理",
    )

    finishSharedOcrBackgroundRead(backgroundRead)
    finishSharedOcrBatch(activeBatch)
    expect(getActiveSharedOcrBackgroundReads("/cases/demo")).toEqual([])
  })

  it("does not let a background read prevent an exclusive batch from starting", () => {
    const backgroundRead = beginSharedOcrBackgroundRead("/cases/demo", "brief.pdf")
    const batch = beginSharedOcrBatch("/cases/demo", "evidence-book", "evidence/")

    expect(batch.owner).toBe("evidence-book")
    finishSharedOcrBatch(batch)
    finishSharedOcrBackgroundRead(backgroundRead)
  })

  it("clears every cache entry in scope including old backends, native extensions and orphan metadata", async () => {
    const cacheFiles = [
      "/cases/demo/.zhenguo/ocr/materials/normal.pdf.txt",
      "/cases/demo/.zhenguo/ocr/materials/normal.pdf.txt.meta.json",
      "/cases/demo/.zhenguo/ocr/materials/old-backend.jpg.txt",
      "/cases/demo/.zhenguo/ocr/materials/old-backend.jpg.txt.meta.json",
      "/cases/demo/.zhenguo/ocr/materials/table.xlsx.txt",
      "/cases/demo/.zhenguo/ocr/materials/table.xlsx.txt.meta.json",
      "/cases/demo/.zhenguo/ocr/materials/orphan.png.txt.meta.json",
      "/cases/demo/.zhenguo/ocr/outside/keep.pdf.txt",
      "/cases/demo/.zhenguo/ocr/outside/keep.pdf.txt.meta.json",
    ]
    mocks.listOcrCacheEntries.mockResolvedValue([
      ["normal.pdf", cacheFiles[0], cacheFiles[1]],
      ["old-backend.jpg", cacheFiles[2], cacheFiles[3]],
      ["table.xlsx", cacheFiles[4], cacheFiles[5]],
      ["orphan.png", null, cacheFiles[6]],
      ["../outside/keep.pdf", cacheFiles[7], cacheFiles[8]],
    ].map(([relative, body, metadata]) => ({
      relativeSourcePath: `materials/${relative}`.replace("materials/../", ""),
      absoluteSourcePath: relative === "../outside/keep.pdf"
        ? "/cases/demo/outside/keep.pdf"
        : `/cases/demo/materials/${relative}`,
      absoluteCachePath: body,
      absoluteMetadataPath: metadata,
    })))
    mocks.listDirectory.mockResolvedValue([
      {
        path: "/cases/demo/.zhenguo/pdf-processing/materials",
        name: "materials",
        is_dir: true,
        children: [
          {
            path: "/cases/demo/.zhenguo/pdf-processing/materials/normal.pdf.json",
            name: "normal.pdf.json",
            is_dir: false,
            size: 10,
          },
          {
            path: "/cases/demo/.zhenguo/pdf-processing/materials/deleted.pdf.json",
            name: "deleted.pdf.json",
            is_dir: false,
            size: 10,
          },
        ],
      },
      {
        path: "/cases/demo/.zhenguo/pdf-processing/outside/keep.pdf.json",
        name: "keep.pdf.json",
        is_dir: false,
        size: 10,
      },
    ])

    await expect(countGlobalOcrCacheEntriesForDirectory(
      "/cases/demo",
      "/cases/demo/materials",
    )).resolves.toBe(6)
    await expect(getGlobalOcrCacheClearSummaryForDirectory(
      "/cases/demo",
      "/cases/demo/materials",
    )).resolves.toEqual({
      textCacheCount: 4,
      checkpointCount: 2,
      totalCount: 6,
    })
    await expect(clearGlobalOcrCacheForDirectory(
      "/cases/demo",
      "/cases/demo/materials",
    )).resolves.toEqual({
      deletedCount: 6,
      textCacheDeletedCount: 4,
      checkpointDeletedCount: 2,
    })

    expect(mocks.deleteFile).toHaveBeenCalledTimes(9)
    expect(mocks.deleteFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/pdf-processing/materials/deleted.pdf.json",
    )
    expect(mocks.deleteFile).not.toHaveBeenCalledWith(expect.stringContaining("/outside/"))
  })

  it("keeps reserved-tree caches when clearing the case-root OCR range", async () => {
    mocks.listOcrCacheEntries.mockResolvedValue([
      {
        relativeSourcePath: "materials/allowed.pdf",
        absoluteSourcePath: "/cases/demo/materials/allowed.pdf",
        absoluteCachePath: "/cases/demo/.zhenguo/ocr/materials/allowed.pdf.txt",
        absoluteMetadataPath: null,
      },
      {
        relativeSourcePath: "drafts/skip.pdf",
        absoluteSourcePath: "/cases/demo/drafts/skip.pdf",
        absoluteCachePath: "/cases/demo/.zhenguo/ocr/drafts/skip.pdf.txt",
        absoluteMetadataPath: null,
      },
      {
        relativeSourcePath: "exports/skip.pdf",
        absoluteSourcePath: "/cases/demo/exports/skip.pdf",
        absoluteCachePath: "/cases/demo/.zhenguo/ocr/exports/skip.pdf.txt",
        absoluteMetadataPath: null,
      },
      {
        relativeSourcePath: "notes/skip.pdf",
        absoluteSourcePath: "/cases/demo/notes/skip.pdf",
        absoluteCachePath: "/cases/demo/.zhenguo/ocr/notes/skip.pdf.txt",
        absoluteMetadataPath: null,
      },
    ])
    mocks.listDirectory.mockResolvedValue([
      {
        path: "/cases/demo/.zhenguo/pdf-processing/custom/allowed.pdf.json",
        name: "allowed.pdf.json",
        is_dir: false,
        size: 10,
      },
      {
        path: "/cases/demo/.zhenguo/pdf-processing/notes/skip.pdf.json",
        name: "skip.pdf.json",
        is_dir: false,
        size: 10,
      },
    ])

    await expect(getGlobalOcrCacheClearSummaryForDirectory(
      "/cases/demo",
      "/cases/demo",
    )).resolves.toEqual({ textCacheCount: 1, checkpointCount: 1, totalCount: 2 })
    await expect(clearGlobalOcrCacheForDirectory(
      "/cases/demo",
      "/cases/demo",
    )).resolves.toEqual({
      deletedCount: 2,
      textCacheDeletedCount: 1,
      checkpointDeletedCount: 1,
    })

    expect(mocks.deleteFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/ocr/materials/allowed.pdf.txt",
    )
    expect(mocks.deleteFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/pdf-processing/custom/allowed.pdf.json",
    )
    expect(mocks.deleteFile).not.toHaveBeenCalledWith(expect.stringMatching(/\/(drafts|exports|notes)\//))
  })

  it("still finds checkpoints when the root is a directory, not a file", async () => {
    // fileExists is false for directories by contract, so probing the
    // checkpoint root with it hid every checkpoint from counting and clearing.
    mocks.fileExists.mockImplementation(async (path: string) => (
      !path.endsWith("/.zhenguo/pdf-processing")
    ))
    mocks.listOcrCacheEntries.mockResolvedValue([])
    mocks.listDirectory.mockResolvedValue([{
      path: "/cases/demo/.zhenguo/pdf-processing/materials/一审笔录/庭前会议笔录.pdf.json",
      name: "庭前会议笔录.pdf.json",
      is_dir: false,
      size: 10,
    }])

    await expect(getGlobalOcrCacheClearSummaryForDirectory(
      "/cases/demo",
      "/cases/demo/materials",
    )).resolves.toEqual({ textCacheCount: 0, checkpointCount: 1, totalCount: 1 })

    await expect(clearGlobalOcrCacheForDirectory(
      "/cases/demo",
      "/cases/demo/materials",
    )).resolves.toMatchObject({ checkpointDeletedCount: 1 })

    expect(mocks.deleteFile).toHaveBeenCalledWith(
      "/cases/demo/.zhenguo/pdf-processing/materials/一审笔录/庭前会议笔录.pdf.json",
    )
  })

  it("rejects cache clearing outside the current case boundary", async () => {
    await expect(clearGlobalOcrCacheForDirectory(
      "/cases/demo",
      "/cases/other",
    )).rejects.toThrow("不在当前案件目录内")
    expect(mocks.deleteFile).not.toHaveBeenCalled()
  })

  it("treats an absent pdf-processing directory as zero checkpoints", async () => {
    mocks.listOcrCacheEntries.mockResolvedValue([{
      relativeSourcePath: "materials/contract.pdf",
      absoluteSourcePath: "/cases/demo/materials/contract.pdf",
      absoluteCachePath: "/cases/demo/.zhenguo/ocr/materials/contract.pdf.txt",
      absoluteMetadataPath: null,
    }])
    mocks.pathExists.mockImplementation(async (path: string) => (
      path !== "/cases/demo/.zhenguo/pdf-processing"
    ))

    await expect(getGlobalOcrCacheClearSummaryForDirectory(
      "/cases/demo",
      "/cases/demo/materials",
    )).resolves.toEqual({
      textCacheCount: 1,
      checkpointCount: 0,
      totalCount: 1,
    })
    expect(mocks.listDirectory).not.toHaveBeenCalled()
  })

  it("matches canonical Windows cache paths without case sensitivity", async () => {
    mocks.listOcrCacheEntries.mockResolvedValue([{
      relativeSourcePath: "materials/contract.pdf",
      absoluteSourcePath: "C:/Cases/Demo/Materials/Contract.pdf",
      absoluteCachePath: "C:/Cases/Demo/.zhenguo/ocr/materials/contract.pdf.txt",
      absoluteMetadataPath: null,
    }])

    await deleteGlobalOcrCache("C:/cases/demo", "c:\\cases\\demo\\materials\\contract.pdf")

    expect(mocks.deleteFile).toHaveBeenCalledWith(
      "C:/Cases/Demo/.zhenguo/ocr/materials/contract.pdf.txt",
    )
  })
})
