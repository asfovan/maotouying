import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  ensureSharedOcrText: vi.fn(),
  readGlobalOcrCache: vi.fn(),
}))

vi.mock("@/lib/ocr-cache", () => ({
  ensureSharedOcrText: mocks.ensureSharedOcrText,
  readGlobalOcrCache: mocks.readGlobalOcrCache,
}))

import { readCaseDocumentTextFromCacheOrSharedOcr } from "@/lib/document-text"

describe("document-text", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.readGlobalOcrCache.mockResolvedValue(null)
    mocks.ensureSharedOcrText.mockResolvedValue({
      text: "ocr text",
      documentResult: null,
      fromCache: false,
    })
  })

  it("returns the shared OCR cache before starting OCR", async () => {
    mocks.readGlobalOcrCache.mockResolvedValue("cached text")
    const onCacheMiss = vi.fn()

    await expect(
      readCaseDocumentTextFromCacheOrSharedOcr({
        casePath: "/cases/demo",
        absoluteFilePath: "/cases/demo/materials/contract.pdf",
        owner: "assistant",
        preferOcr: true,
        onCacheMiss,
      }),
    ).resolves.toEqual({
      text: "cached text",
      source: "cache",
    })

    expect(onCacheMiss).not.toHaveBeenCalled()
    expect(mocks.ensureSharedOcrText).not.toHaveBeenCalled()
  })

  it("passes preferOcr through to the shared OCR reader on cache miss", async () => {
    const onCacheMiss = vi.fn()

    await expect(
      readCaseDocumentTextFromCacheOrSharedOcr({
        casePath: "/cases/demo",
        absoluteFilePath: "/cases/demo/materials/contract.pdf",
        owner: "timeline",
        ocrConfig: {
          engine: "glm",
          apiUrl: "https://api.example.com/layout_parsing",
          apiKey: "test-key",
          model: "glm-ocr",
        },
        preferOcr: true,
        bumpDataVersion: true,
        onCacheMiss,
      }),
    ).resolves.toEqual({
      text: "ocr text",
      source: "ocr",
    })

    expect(onCacheMiss).toHaveBeenCalledTimes(1)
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
      preferOcr: true,
      emptyTextFallback: undefined,
      bumpDataVersion: true,
      onProgress: undefined,
    })
  })

  it("keeps preferOcr disabled for shared OCR consumers that stay on the legacy strategy", async () => {
    await readCaseDocumentTextFromCacheOrSharedOcr({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/materials/table.xlsx",
      owner: "timeline",
      ocrConfig: {
        engine: "glm",
        apiUrl: "https://api.example.com/layout_parsing",
        apiKey: "test-key",
        model: "glm-ocr",
      },
    })

    expect(mocks.ensureSharedOcrText).toHaveBeenCalledWith({
      casePath: "/cases/demo",
      absoluteFilePath: "/cases/demo/materials/table.xlsx",
      ocrConfig: {
        engine: "glm",
        apiUrl: "https://api.example.com/layout_parsing",
        apiKey: "test-key",
        model: "glm-ocr",
      },
      owner: "timeline",
      preferOcr: false,
      emptyTextFallback: undefined,
      bumpDataVersion: false,
      onProgress: undefined,
    })
  })
})
