import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  readDocumentAsMarkdown: vi.fn(),
  ftsIndexFile: vi.fn(),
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
  deleteFile: vi.fn(),
  fileExists: vi.fn(),
  listDirectory: vi.fn(),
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
  beginSharedOcrBatch,
  ensureSharedOcrText,
  finishSharedOcrBatch,
  resetSharedOcrRuntimeForTests,
} from "@/lib/ocr-cache"

describe("ocr-cache shared coordination", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetSharedOcrRuntimeForTests()
    mocks.readFile.mockRejectedValue(new Error("cache miss"))
    mocks.writeFile.mockResolvedValue(undefined)
    mocks.ftsIndexFile.mockResolvedValue(undefined)
  })

  it("deduplicates concurrent OCR reads for the same file and persists artifacts once", async () => {
    mocks.readDocumentAsMarkdown.mockResolvedValue({
      markdown: "OCR text",
      usedOcr: true,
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
    expect(mocks.writeFile).toHaveBeenCalledTimes(1)
    expect(mocks.ftsIndexFile).toHaveBeenCalledTimes(1)
    expect(mocks.bumpDataVersion).toHaveBeenCalledTimes(1)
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
})
