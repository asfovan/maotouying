import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  ensureSharedOcrText: vi.fn(),
  getFileFingerprint: vi.fn(),
  persistGlobalOcrCacheArtifact: vi.fn(),
  preprocessFile: vi.fn(),
  readGlobalOcrCache: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  getFileFingerprint: mocks.getFileFingerprint,
  preprocessFile: mocks.preprocessFile,
}))

vi.mock("@/lib/ocr-cache", () => ({
  ensureSharedOcrText: mocks.ensureSharedOcrText,
  persistGlobalOcrCacheArtifact: mocks.persistGlobalOcrCacheArtifact,
  readGlobalOcrCache: mocks.readGlobalOcrCache,
}))

import { readCaseDocumentText, readCaseDocumentTextFromCacheOrSharedOcr } from "@/lib/document-text"

describe("document-text", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.readGlobalOcrCache.mockResolvedValue(null)
    mocks.preprocessFile.mockResolvedValue("native text")
    mocks.getFileFingerprint.mockResolvedValue({
      sizeBytes: 11,
      modifiedNs: "1234567890",
      sha256: "a".repeat(64),
    })
    mocks.persistGlobalOcrCacheArtifact.mockResolvedValue(undefined)
    mocks.ensureSharedOcrText.mockResolvedValue({
      text: "ocr text",
      documentResult: {
        markdown: "ocr text",
        usedOcr: true,
        complete: true,
        warnings: [],
      },
      fromCache: false,
    })
  })

  it("returns the shared cache before starting a new read", async () => {
    mocks.readGlobalOcrCache.mockResolvedValue("cached text")
    const onCacheMiss = vi.fn()

    await expect(
      readCaseDocumentText({
        casePath: "/cases/demo",
        absoluteFilePath: "/cases/demo/materials/contract.pdf",
        owner: "assistant",
        onCacheMiss,
      }),
    ).resolves.toEqual({
      text: "cached text",
      source: "cache",
      complete: true,
      warnings: [],
      missingPages: [],
    })

    expect(onCacheMiss).not.toHaveBeenCalled()
    expect(mocks.ensureSharedOcrText).not.toHaveBeenCalled()
    expect(mocks.preprocessFile).not.toHaveBeenCalled()
  })

  it("converts html tables that survive in an existing cache entry", async () => {
    // 缓存可能是转换器修好之前写入的。整理流程读的就是这里——不转换的话
    // 那一段会成为全文唯一带 HTML 表格的内容，导致覆盖率检查失败。
    mocks.readGlobalOcrCache.mockResolvedValue(
      "前言\n\n<table><tr><td>项目</td><td>金额</td></tr></table>\n\n结尾",
    )

    const result = await readCaseDocumentText({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/materials/contract.pdf",
      owner: "assistant",
    })

    expect(result.source).toBe("cache")
    expect(result.text).not.toContain("<table")
    expect(result.text).toContain("| 项目 | 金额 |")
    for (const text of ["前言", "结尾"]) {
      expect(result.text).toContain(text)
    }
  })

  it("keeps PDF on the smart shared-read path with preferOcr disabled", async () => {
    mocks.ensureSharedOcrText.mockResolvedValue({
      text: "pdf text",
      documentResult: {
        markdown: "pdf text",
        usedOcr: false,
        complete: true,
        warnings: [],
      },
      fromCache: false,
    })

    await expect(
      readCaseDocumentText({
        casePath: "/cases/demo",
        absoluteFilePath: "/cases/demo/materials/contract.pdf",
        owner: "timeline",
        ocrConfig: {
          engine: "glm",
          apiUrl: "https://api.example.com/layout_parsing",
          apiKey: "test-key",
          model: "glm-ocr",
        },
        bumpDataVersion: true,
      }),
    ).resolves.toEqual({
      text: "pdf text",
      source: "native",
      complete: true,
      warnings: [],
      missingPages: [],
    })

    expect(mocks.ensureSharedOcrText).toHaveBeenCalledWith({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/materials/contract.pdf",
      ocrConfig: {
        engine: "glm",
        apiUrl: "https://api.example.com/layout_parsing",
        apiKey: "test-key",
        model: "glm-ocr",
      },
      owner: "timeline",
      preferOcr: false,
      emptyTextFallback: undefined,
      bumpDataVersion: true,
      onProgress: undefined,
    })
    expect(mocks.preprocessFile).not.toHaveBeenCalled()
  })

  it("routes DOCX to native preprocess and persists the shared cache", async () => {
    await expect(
      readCaseDocumentText({
        casePath: "/cases/demo",
        absoluteFilePath: "/cases/demo/materials/contract.docx",
        owner: "contract-review",
        bumpDataVersion: true,
      }),
    ).resolves.toEqual({
      text: "native text",
      source: "native",
      complete: true,
      warnings: [],
      missingPages: [],
    })

    expect(mocks.preprocessFile).toHaveBeenCalledWith("/cases/demo/materials/contract.docx")
    expect(mocks.persistGlobalOcrCacheArtifact).toHaveBeenCalledWith(
      "/cases/demo",
      "/cases/demo/materials/contract.docx",
      "native text",
      {
        reindex: true,
        bumpDataVersion: true,
        sourceFingerprint: {
          sizeBytes: 11,
          modifiedNs: "1234567890",
          sha256: "a".repeat(64),
        },
      },
    )
    expect(mocks.ensureSharedOcrText).not.toHaveBeenCalled()
  })

  it("does not persist native parse results after abort", async () => {
    const controller = new AbortController()
    mocks.preprocessFile.mockImplementationOnce(async () => {
      controller.abort()
      return "native text"
    })

    await expect(
      readCaseDocumentText({
        casePath: "/cases/demo",
        absoluteFilePath: "/cases/demo/materials/contract.docx",
        owner: "assistant",
        signal: controller.signal,
      }),
    ).rejects.toThrow("ABORTED")

    expect(mocks.persistGlobalOcrCacheArtifact).not.toHaveBeenCalled()
  })

  it("forces images onto OCR when the shared cache misses", async () => {
    await readCaseDocumentText({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/evidence/photo.jpg",
      owner: "assistant",
      ocrConfig: {
        engine: "glm",
        apiUrl: "https://api.example.com/layout_parsing",
        apiKey: "test-key",
        model: "glm-ocr",
      },
    })

    expect(mocks.ensureSharedOcrText).toHaveBeenCalledWith({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/evidence/photo.jpg",
      ocrConfig: {
        engine: "glm",
        apiUrl: "https://api.example.com/layout_parsing",
        apiKey: "test-key",
        model: "glm-ocr",
      },
      owner: "assistant",
      preferOcr: true,
      emptyTextFallback: undefined,
      bumpDataVersion: false,
      onProgress: undefined,
    })
  })

  it("passes abort signal to shared OCR reads", async () => {
    const controller = new AbortController()

    await readCaseDocumentText({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/evidence/photo.jpg",
      owner: "assistant",
      ocrConfig: {
        engine: "glm",
        apiUrl: "https://api.example.com/layout_parsing",
        apiKey: "test-key",
        model: "glm-ocr",
      },
      signal: controller.signal,
    })

    expect(mocks.ensureSharedOcrText).toHaveBeenCalledWith(
      expect.objectContaining({
        absoluteFilePath: "/cases/demo/evidence/photo.jpg",
        signal: controller.signal,
      }),
    )
  })

  it("keeps the legacy helper name compatible while forwarding direct-OCR overrides", async () => {
    await readCaseDocumentTextFromCacheOrSharedOcr({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/materials/contract.pdf",
      owner: "assistant",
      ocrConfig: {
        engine: "glm",
        apiUrl: "https://api.example.com/layout_parsing",
        apiKey: "test-key",
        model: "glm-ocr",
      },
      preferOcr: true,
    })

    expect(mocks.ensureSharedOcrText).toHaveBeenCalledWith(
      expect.objectContaining({
        absoluteFilePath: "/cases/demo/materials/contract.pdf",
        preferOcr: true,
      }),
    )
  })

  it("rejects partial document reads by default while preserving checkpoint text", async () => {
    mocks.ensureSharedOcrText.mockResolvedValue({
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

    await expect(readCaseDocumentText({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/materials/partial.pdf",
      owner: "timeline",
    })).rejects.toThrow("第 2 页")
  })

  it("allows explicitly partial reads for ordinary chat windows", async () => {
    mocks.ensureSharedOcrText.mockResolvedValue({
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

    await expect(readCaseDocumentText({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/materials/partial.pdf",
      owner: "assistant",
      allowPartial: true,
    })).resolves.toEqual({
      text: "第一页正文",
      source: "ocr",
      complete: false,
      warnings: ["第 2 页页边界缺失"],
      missingPages: [2],
    })
  })
})
