import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  canonicalizePath: vi.fn(),
  listDirectory: vi.fn(),
  preprocessFile: vi.fn(),
  readFile: vi.fn(),
  readDocumentAsMarkdown: vi.fn(),
  readGlobalOcrCache: vi.fn(),
  searchInDirectory: vi.fn(),
  getLlmConfigForOcr: vi.fn(),
  writeGlobalOcrCache: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  canonicalizePath: mocks.canonicalizePath,
  listDirectory: mocks.listDirectory,
  preprocessFile: mocks.preprocessFile,
  readFile: mocks.readFile,
  searchInDirectory: mocks.searchInDirectory,
}))

vi.mock("@/commands/documents", () => ({
  readDocumentAsMarkdown: mocks.readDocumentAsMarkdown,
}))

vi.mock("@/hooks/use-llm-config-for-ocr", () => ({
  getLlmConfigForOcr: mocks.getLlmConfigForOcr,
}))

vi.mock("@/lib/ocr-cache", () => ({
  readGlobalOcrCache: mocks.readGlobalOcrCache,
  writeGlobalOcrCache: mocks.writeGlobalOcrCache,
}))

import { useChatStore } from "@/stores/chat-store"
import { assertWithinCase, executeToolCall } from "@/lib/ai-tools"

describe("ai-tools", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useChatStore.getState().reset()
    mocks.canonicalizePath.mockImplementation(async (path: string) => path)
    mocks.getLlmConfigForOcr.mockReturnValue({
      engine: "glm",
      apiUrl: "https://api.example.com/layout_parsing",
      apiKey: "test-key",
      model: "glm-ocr",
    })
    mocks.readGlobalOcrCache.mockResolvedValue(null)
    mocks.writeGlobalOcrCache.mockResolvedValue(undefined)
  })

  it("rejects paths outside the current case", async () => {
    mocks.canonicalizePath
      .mockResolvedValueOnce("/cases/demo")
      .mockResolvedValueOnce("/outside/secret.txt")

    await expect(assertWithinCase("/cases/demo/link.txt", "/cases/demo")).rejects.toThrow("路径越权")
  })

  it("uses readDocumentAsMarkdown for OCR-capable document extensions", async () => {
    mocks.readDocumentAsMarkdown.mockResolvedValue({
      markdown: "markdown result",
      usedOcr: false,
      warnings: [],
    })
    mocks.canonicalizePath.mockImplementation(async (path: string) => path)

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

    expect(mocks.readDocumentAsMarkdown).toHaveBeenCalledWith(
      "/cases/demo/materials/contract.pdf",
      {
        engine: "glm",
        apiUrl: "https://api.example.com/layout_parsing",
        apiKey: "test-key",
        model: "glm-ocr",
      },
    )
    expect(mocks.preprocessFile).not.toHaveBeenCalled()
    expect(mocks.readFile).not.toHaveBeenCalled()
  })

  it("uses the global OCR cache before calling OCR again", async () => {
    mocks.readGlobalOcrCache.mockResolvedValue("cached markdown")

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

    expect(mocks.readGlobalOcrCache).toHaveBeenCalledWith(
      "/cases/demo",
      "/cases/demo/materials/contract.pdf",
    )
    expect(useChatStore.getState().streamingStatusText).toBe("已命中 OCR 缓存：contract.pdf")
    expect(mocks.readDocumentAsMarkdown).not.toHaveBeenCalled()
    expect(mocks.writeGlobalOcrCache).not.toHaveBeenCalled()
  })

  it("writes the global OCR cache after a successful first OCR read", async () => {
    mocks.readDocumentAsMarkdown.mockResolvedValue({
      markdown: "  markdown result  ",
      usedOcr: true,
      warnings: [],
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
    ).resolves.toContain("  markdown result  ")

    expect(mocks.writeGlobalOcrCache).toHaveBeenCalledWith(
      "/cases/demo",
      "/cases/demo/materials/contract.pdf",
      "markdown result",
    )
    expect(useChatStore.getState().ocrCachingFile).toBeNull()
  })

  it("falls back to preprocess_file when markdown extraction fails for pdf/docx", async () => {
    mocks.readDocumentAsMarkdown.mockRejectedValue(new Error("wrapper failed"))
    mocks.preprocessFile.mockResolvedValue("fallback result")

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
    ).resolves.toContain("fallback result")

    expect(mocks.preprocessFile).toHaveBeenCalledWith("/cases/demo/materials/contract.pdf")
  })

  it("still uses preprocess_file for legacy office-like extensions", async () => {
    mocks.preprocessFile.mockResolvedValue("sheet result")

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

    expect(mocks.preprocessFile).toHaveBeenCalledWith("/cases/demo/materials/table.xlsx")
    expect(mocks.readDocumentAsMarkdown).not.toHaveBeenCalled()
  })

  it("resolves case-relative paths before reading files", async () => {
    mocks.canonicalizePath
      .mockResolvedValueOnce("/cases/demo")
      .mockResolvedValueOnce("/cases/demo/notes/sample.md")
    mocks.readFile.mockResolvedValue("hello")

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

    expect(mocks.readFile).toHaveBeenCalledWith("/cases/demo/notes/sample.md")
  })

  it("cleans noisy model path arguments before reading", async () => {
    mocks.canonicalizePath
      .mockResolvedValueOnce("/cases/demo")
      .mockResolvedValueOnce("/cases/demo/notes/sample.md")
    mocks.readFile.mockResolvedValue("hello")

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

    expect(mocks.readFile).toHaveBeenCalledWith("/cases/demo/notes/sample.md")
  })

  it("falls back to materials category paths when the model omits the materials prefix", async () => {
    mocks.canonicalizePath.mockImplementation(async (path: string) => {
      if (path === "/cases/demo") return path
      if (path === "/cases/demo/materials/evidence/sample.md") return path
      throw new Error("not found")
    })
    mocks.readFile.mockResolvedValue("hello")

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

    expect(mocks.readFile).toHaveBeenCalledWith("/cases/demo/materials/evidence/sample.md")
  })

  it("falls back to searching the case tree when the model only passes a basename", async () => {
    mocks.canonicalizePath.mockImplementation(async (path: string) => {
      if (path === "/cases/demo") return path
      if (path === "/cases/demo/materials/evidence/sample.md") return path
      throw new Error("not found")
    })
    mocks.listDirectory.mockResolvedValue([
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
    ])
    mocks.readFile.mockResolvedValue("hello")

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

    expect(mocks.readFile).toHaveBeenCalledWith("/cases/demo/materials/evidence/sample.md")
  })

  it("truncates list_directory results by max_entries", async () => {
    mocks.listDirectory.mockResolvedValue([
      { name: "a.md", path: "/cases/demo/a.md", is_dir: false, size: 10 },
      { name: "b.md", path: "/cases/demo/b.md", is_dir: false, size: 11 },
      { name: "c.md", path: "/cases/demo/c.md", is_dir: false, size: 12 },
    ])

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
    )
  })
})
