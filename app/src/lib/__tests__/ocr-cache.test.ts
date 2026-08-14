import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  deleteFile: vi.fn(),
  fileExists: vi.fn(),
  preprocessFile: vi.fn(),
  readDocumentAsMarkdown: vi.fn(),
  ftsIndexFile: vi.fn(),
  getFileFingerprint: vi.fn(),
  listDirectory: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  bumpDataVersion: vi.fn(),
}))

vi.mock("@/commands/documents", () => ({
  readDocumentAsMarkdown: mocks.readDocumentAsMarkdown,
}))

vi.mock("@/commands/fts", () => ({
  ftsIndexFile: mocks.ftsIndexFile,
}))

vi.mock("@/commands/fs", () => ({
  deleteFile: mocks.deleteFile,
  fileExists: mocks.fileExists,
  getFileFingerprint: mocks.getFileFingerprint,
  listDirectory: mocks.listDirectory,
  preprocessFile: mocks.preprocessFile,
  readFile: mocks.readFile,
  writeFile: mocks.writeFile,
}))

vi.mock("@/stores/app-store", () => ({
  useAppStore: {
    getState: () => ({
      bumpDataVersion: mocks.bumpDataVersion,
    }),
  },
}))

import {
  OCR_CACHE_EXTRACTOR_VERSION,
  beginSharedOcrBatch,
  clearGlobalOcrCacheForDirectory,
  countGlobalOcrCacheEntriesForDirectory,
  ensureSharedOcrText,
  finishSharedOcrBatch,
  isOcrSupportedFile,
  readGlobalOcrCache,
  resetSharedOcrRuntimeForTests,
  runOcrCache,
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
    mocks.readFile.mockRejectedValue(new Error("cache miss"))
    mocks.deleteFile.mockResolvedValue(undefined)
    mocks.fileExists.mockResolvedValue(true)
    mocks.writeFile.mockResolvedValue(undefined)
    mocks.ftsIndexFile.mockResolvedValue(undefined)
    mocks.preprocessFile.mockResolvedValue("native text")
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
    expect(mocks.writeFile).toHaveBeenCalledTimes(2)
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

    const metadataCall = mocks.writeFile.mock.calls.find(([path]) =>
      String(path).endsWith(".meta.json"),
    )
    expect(metadataCall).toBeDefined()
    expect(JSON.parse(String(metadataCall?.[1]))).toMatchObject({
      schemaVersion: 3,
      extractor: {
        kind: "ocr",
        backends: ["baidu:document_parse"],
      },
    })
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

    expect(mocks.writeFile).not.toHaveBeenCalled()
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

    expect(mocks.writeFile).not.toHaveBeenCalled()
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
    expect(mocks.writeFile).toHaveBeenCalledTimes(2)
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

  it("reuses cache only when metadata and the full source fingerprint match", async () => {
    mocks.readFile.mockImplementation(async (path: string) => {
      if (path.endsWith(".meta.json")) {
        return JSON.stringify({
          schemaVersion: 2,
          sourceRelativePath: "materials/contract.pdf",
          sourceFingerprint: {
            sizeBytes: 8,
            modifiedNs: "1234567890",
            sha256: "b".repeat(64),
          },
          extractor: {
            kind: "ocr",
            version: OCR_CACHE_EXTRACTOR_VERSION,
            model: "glm-ocr",
          },
          createdAt: "2026-07-13T00:00:00.000Z",
        })
      }
      if (path.endsWith("contract.pdf.txt")) {
        return "verified cache"
      }
      throw new Error(`Unexpected path: ${path}`)
    })

    await expect(readGlobalOcrCache(
      "/cases/demo",
      "/cases/demo/materials/contract.pdf",
      { ocrModel: "glm-ocr" },
    )).resolves.toBe("verified cache")
  })

  it("invalidates same-size same-mtime cache when SHA-256 changes", async () => {
    mocks.readFile.mockImplementation(async (path: string) => {
      if (!path.endsWith(".meta.json")) {
        throw new Error("stale cache body must not be read")
      }
      return JSON.stringify({
        schemaVersion: 2,
        sourceRelativePath: "materials/contract.pdf",
        sourceFingerprint: {
          sizeBytes: 8,
          modifiedNs: "1234567890",
          sha256: "stale".padEnd(64, "0"),
        },
        extractor: {
          kind: "native",
          version: OCR_CACHE_EXTRACTOR_VERSION,
        },
        createdAt: "2026-07-13T00:00:00.000Z",
      })
    })

    await expect(readGlobalOcrCache(
      "/cases/demo",
      "/cases/demo/materials/contract.pdf",
    )).resolves.toBeNull()
    expect(mocks.readFile).toHaveBeenCalledTimes(1)
  })

  it("invalidates OCR cache generated by another model", async () => {
    mocks.readFile.mockResolvedValue(JSON.stringify({
      schemaVersion: 2,
      sourceRelativePath: "materials/contract.pdf",
      sourceFingerprint: {
        sizeBytes: 8,
        modifiedNs: "1234567890",
        sha256: "b".repeat(64),
      },
      extractor: {
        kind: "ocr",
        version: OCR_CACHE_EXTRACTOR_VERSION,
        model: "old-model",
      },
      createdAt: "2026-07-13T00:00:00.000Z",
    }))

    await expect(readGlobalOcrCache(
      "/cases/demo",
      "/cases/demo/materials/contract.pdf",
      { ocrModel: "new-model" },
    )).resolves.toBeNull()
    expect(mocks.readFile).toHaveBeenCalledTimes(1)
  })

  it("reuses cache generated by the currently selected Baidu backend", async () => {
    mocks.readFile.mockImplementation(async (path: string) => {
      if (path.endsWith(".meta.json")) {
        return JSON.stringify({
          schemaVersion: 3,
          sourceRelativePath: "materials/contract.pdf",
          sourceFingerprint: {
            sizeBytes: 8,
            modifiedNs: "1234567890",
            sha256: "b".repeat(64),
          },
          extractor: {
            kind: "ocr",
            version: OCR_CACHE_EXTRACTOR_VERSION,
            backends: ["baidu:document_parse"],
          },
          createdAt: "2026-07-17T00:00:00.000Z",
        })
      }
      return "baidu cache"
    })

    await expect(readGlobalOcrCache(
      "/cases/demo",
      "/cases/demo/materials/contract.pdf",
      { ocrBackends: ["glm:glm-ocr", "baidu:document_parse"] },
    )).resolves.toBe("baidu cache")
  })

  it("invalidates cache generated by another Baidu mode", async () => {
    mocks.readFile.mockResolvedValue(JSON.stringify({
      schemaVersion: 3,
      sourceRelativePath: "materials/contract.pdf",
      sourceFingerprint: {
        sizeBytes: 8,
        modifiedNs: "1234567890",
        sha256: "b".repeat(64),
      },
      extractor: {
        kind: "ocr",
        version: OCR_CACHE_EXTRACTOR_VERSION,
        backends: ["baidu:document_parse"],
      },
      createdAt: "2026-07-17T00:00:00.000Z",
    }))

    await expect(readGlobalOcrCache(
      "/cases/demo",
      "/cases/demo/materials/contract.pdf",
      { ocrBackends: ["glm:glm-ocr", "baidu:accurate_basic"] },
    )).resolves.toBeNull()
    expect(mocks.readFile).toHaveBeenCalledTimes(1)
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
    mocks.listDirectory.mockResolvedValue(cacheFiles.map((path) => ({
      path,
      name: path.split("/").at(-1) ?? path,
      is_dir: false,
      size: 1,
    })))

    await expect(countGlobalOcrCacheEntriesForDirectory(
      "/cases/demo",
      "/cases/demo/materials",
    )).resolves.toBe(4)
    await expect(clearGlobalOcrCacheForDirectory(
      "/cases/demo",
      "/cases/demo/materials",
    )).resolves.toEqual({ deletedCount: 4 })

    expect(mocks.deleteFile).toHaveBeenCalledTimes(7)
    expect(mocks.deleteFile).not.toHaveBeenCalledWith(expect.stringContaining("/outside/"))
  })
})
