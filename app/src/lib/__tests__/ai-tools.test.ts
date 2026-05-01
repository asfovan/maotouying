import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  canonicalizePath: vi.fn(),
  listDirectoryEntries: vi.fn(),
  readCaseDocumentText: vi.fn(),
  readFile: vi.fn(),
  readTextFileRange: vi.fn(),
  searchInDirectory: vi.fn(),
  getLlmConfigForOcr: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  canonicalizePath: mocks.canonicalizePath,
  listDirectoryEntries: mocks.listDirectoryEntries,
  readFile: mocks.readFile,
  readTextFileRange: mocks.readTextFileRange,
  searchInDirectory: mocks.searchInDirectory,
}))

vi.mock("@/hooks/use-llm-config-for-ocr", () => ({
  getLlmConfigForOcr: mocks.getLlmConfigForOcr,
}))

vi.mock("@/lib/document-text", () => ({
  UNIFIED_DOCUMENT_READ_EXTENSIONS: new Set(["pdf", "docx", "doc", "xls", "xlsx", "jpg", "jpeg", "png"]),
  readCaseDocumentText: mocks.readCaseDocumentText,
}))

import { useChatStore } from "@/stores/chat-store"
import { useAppStore } from "@/stores/app-store"
import { assertWithinCase, executeToolCall } from "@/lib/ai-tools"

describe("ai-tools", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useChatStore.getState().reset()
    useAppStore.setState({
      currentCase: null,
      fileTree: [],
    })
    mocks.canonicalizePath.mockImplementation(async (path: string) => path)
    mocks.readTextFileRange.mockResolvedValue({
      text: "hello",
      totalBytes: 5,
      nextOffset: 5,
    })
    mocks.getLlmConfigForOcr.mockReturnValue({
      engine: "glm",
      apiUrl: "https://api.example.com/layout_parsing",
      apiKey: "test-key",
      model: "glm-ocr",
    })
    mocks.readCaseDocumentText.mockResolvedValue({
      text: "markdown result",
      source: "ocr",
    })
  })

  it("rejects paths outside the current case", async () => {
    mocks.canonicalizePath
      .mockResolvedValueOnce("/cases/demo")
      .mockResolvedValueOnce("/outside/secret.txt")

    await expect(assertWithinCase("/cases/demo/link.txt", "/cases/demo")).rejects.toThrow("路径越权")
  })

  it("uses the unified document reader for OCR-capable document extensions", async () => {
    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "/cases/demo/materials/contract.pdf" }),
          },
        },
        "/cases/demo",
      ),
    ).resolves.toContain("markdown result")

    expect(mocks.readCaseDocumentText).toHaveBeenCalledWith(
      expect.objectContaining({
        absoluteFilePath: "/cases/demo/materials/contract.pdf",
        bumpDataVersion: true,
        casePath: "/cases/demo",
        ocrConfig: {
          engine: "glm",
          apiUrl: "https://api.example.com/layout_parsing",
          apiKey: "test-key",
          model: "glm-ocr",
        },
        owner: "assistant",
        onCacheMiss: expect.any(Function),
        onProgress: expect.any(Function),
      }),
    )
    expect(mocks.readFile).not.toHaveBeenCalled()
  })

  it("surfaces cache hits without triggering another read path", async () => {
    mocks.readCaseDocumentText.mockResolvedValue({
      text: "cached markdown",
      source: "cache",
    })

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "/cases/demo/materials/contract.pdf" }),
          },
        },
        "/cases/demo",
      ),
    ).resolves.toContain("cached markdown")

    expect(useChatStore.getState().streamingStatusText).toBe("已命中 OCR 缓存：contract.pdf")
    expect(mocks.readCaseDocumentText).toHaveBeenCalledTimes(1)
  })

  it("clears OCR progress after a successful first document read", async () => {
    mocks.readCaseDocumentText.mockResolvedValue({
      text: "  markdown result  ",
      source: "native",
    })

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "/cases/demo/materials/contract.docx" }),
          },
        },
        "/cases/demo",
      ),
    ).resolves.toContain("  markdown result  ")

    expect(useChatStore.getState().ocrCachingFile).toBeNull()
  })

  it("does not fall back to plain file reads when unified document extraction fails", async () => {
    mocks.readCaseDocumentText.mockRejectedValue(new Error("wrapper failed"))

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "/cases/demo/materials/contract.pdf" }),
          },
        },
        "/cases/demo",
      ),
    ).rejects.toThrow("wrapper failed")

    expect(mocks.readFile).not.toHaveBeenCalled()
  })

  it("routes XLSX through the unified document reader instead of preprocess-only logic", async () => {
    mocks.readCaseDocumentText.mockResolvedValue({
      text: "sheet result",
      source: "native",
    })

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "/cases/demo/materials/table.xlsx" }),
          },
        },
        "/cases/demo",
      ),
    ).resolves.toContain("sheet result")

    expect(mocks.readCaseDocumentText).toHaveBeenCalledWith(
      expect.objectContaining({
        absoluteFilePath: "/cases/demo/materials/table.xlsx",
      }),
    )
  })

  it("passes abort signal to unified document reads", async () => {
    const controller = new AbortController()

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "/cases/demo/materials/contract.pdf" }),
          },
        },
        "/cases/demo",
        {
          signal: controller.signal,
        },
      ),
    ).resolves.toContain("markdown result")

    expect(mocks.readCaseDocumentText).toHaveBeenCalledWith(
      expect.objectContaining({
        absoluteFilePath: "/cases/demo/materials/contract.pdf",
        signal: controller.signal,
      }),
    )
  })

  it("resolves case-relative paths before reading files", async () => {
    mocks.canonicalizePath
      .mockResolvedValueOnce("/cases/demo")
      .mockResolvedValueOnce("/cases/demo/notes/sample.md")

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "notes/sample.md" }),
          },
        },
        "/cases/demo",
      ),
    ).resolves.toBe("hello")

    expect(mocks.readTextFileRange).toHaveBeenCalledWith("/cases/demo/notes/sample.md", 0, 8192)
    expect(mocks.readFile).not.toHaveBeenCalled()
  })

  it("cleans noisy model path arguments before reading", async () => {
    mocks.canonicalizePath
      .mockResolvedValueOnce("/cases/demo")
      .mockResolvedValueOnce("/cases/demo/notes/sample.md")

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "`@notes/sample.md` 这份材料讲了什么？" }),
          },
        },
        "/cases/demo",
      ),
    ).resolves.toBe("hello")

    expect(mocks.readTextFileRange).toHaveBeenCalledWith("/cases/demo/notes/sample.md", 0, 8192)
  })

  it("falls back to materials category paths when the model omits the materials prefix", async () => {
    mocks.canonicalizePath.mockImplementation(async (path: string) => {
      if (path === "/cases/demo") return path
      if (path === "/cases/demo/materials/evidence/sample.md") return path
      throw new Error("not found")
    })

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "evidence/sample.md" }),
          },
        },
        "/cases/demo",
      ),
    ).resolves.toBe("hello")

    expect(mocks.readTextFileRange).toHaveBeenCalledWith(
      "/cases/demo/materials/evidence/sample.md",
      0,
      8192,
    )
  })

  it("falls back to searching the case tree when the model only passes a basename", async () => {
    mocks.canonicalizePath.mockImplementation(async (path: string) => {
      if (path === "/cases/demo") return path
      if (path === "/cases/demo/materials/evidence/sample.md") return path
      throw new Error("not found")
    })
    useAppStore.setState({
      currentCase: {
        name: "demo",
        path: "/cases/demo",
        createdAt: "2026-05-01T00:00:00.000Z",
      },
      fileTree: [
        {
          name: "materials",
          path: "/cases/demo/materials",
          is_dir: true,
          children: [
            {
              name: "evidence",
              path: "/cases/demo/materials/evidence",
              is_dir: true,
              children: [
                {
                  name: "sample.md",
                  path: "/cases/demo/materials/evidence/sample.md",
                  is_dir: false,
                },
              ],
            },
          ],
        },
      ],
    })

    await expect(
      executeToolCall(
        {
          function: {
            name: "read_file",
            arguments: JSON.stringify({ path: "sample.md" }),
          },
        },
        "/cases/demo",
      ),
    ).resolves.toBe("hello")

    expect(mocks.readTextFileRange).toHaveBeenCalledWith(
      "/cases/demo/materials/evidence/sample.md",
      0,
      8192,
    )
  })

  it("truncates list_directory results by max_entries", async () => {
    mocks.listDirectoryEntries.mockResolvedValue({
      entries: [
        { name: "a.md", path: "/cases/demo/a.md", is_dir: false, size: 10 },
        { name: "b.md", path: "/cases/demo/b.md", is_dir: false, size: 11 },
      ],
      truncated: true,
      total: 3,
    })

    const result = await executeToolCall(
      {
        function: {
          name: "list_directory",
          arguments: JSON.stringify({ path: "/cases/demo", max_entries: 2 }),
        },
      },
      "/cases/demo",
    )

    expect(JSON.parse(result)).toEqual({
      entries: [
        { name: "a.md", path: "a.md", type: "file", size: 10, ext: ".md" },
        { name: "b.md", path: "b.md", type: "file", size: 11, ext: ".md" },
      ],
      truncated: true,
      total: 3,
    })
    expect(mocks.listDirectoryEntries).toHaveBeenCalledWith("/cases/demo", {
      recursive: false,
      maxEntries: 2,
      maxDepth: 1,
    })
  })

  it("passes casePath to directory search so Rust can read global OCR cache", async () => {
    mocks.searchInDirectory.mockResolvedValue({
      matches: [],
      truncated: false,
      total: 0,
      scanned_files: 0,
      skipped_files: [],
    })

    await executeToolCall(
      {
        function: {
          name: "search_in_directory",
          arguments: JSON.stringify({ path: "/cases/demo/materials", query: "付款" }),
        },
      },
      "/cases/demo",
    )

    expect(mocks.searchInDirectory).toHaveBeenCalledWith(
      "/cases/demo/materials",
      "付款",
      false,
      50,
      "/cases/demo",
      {
        signal: undefined,
        onProgress: undefined,
      },
    )
  })

  it("passes abort signal and progress callback to directory search", async () => {
    mocks.searchInDirectory.mockResolvedValue({
      matches: [],
      truncated: false,
      total: 0,
      scanned_files: 0,
      skipped_files: [],
    })
    const controller = new AbortController()
    const onProgress = vi.fn()

    await executeToolCall(
      {
        function: {
          name: "search_in_directory",
          arguments: JSON.stringify({ path: "/cases/demo/materials", query: "付款" }),
        },
      },
      "/cases/demo",
      {
        signal: controller.signal,
        onProgress,
      },
    )

    expect(mocks.searchInDirectory).toHaveBeenCalledWith(
      "/cases/demo/materials",
      "付款",
      false,
      50,
      "/cases/demo",
      {
        signal: controller.signal,
        onProgress,
      },
    )
  })
})
