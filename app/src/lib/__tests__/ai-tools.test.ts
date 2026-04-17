import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  canonicalizePath: vi.fn(),
  listDirectory: vi.fn(),
  preprocessFile: vi.fn(),
  readFile: vi.fn(),
  searchInDirectory: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  canonicalizePath: mocks.canonicalizePath,
  listDirectory: mocks.listDirectory,
  preprocessFile: mocks.preprocessFile,
  readFile: mocks.readFile,
  searchInDirectory: mocks.searchInDirectory,
}))

import { assertWithinCase, executeToolCall } from "@/lib/ai-tools"

describe("ai-tools", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.canonicalizePath.mockImplementation(async (path: string) => path)
  })

  it("rejects paths outside the current case", async () => {
    mocks.canonicalizePath
      .mockResolvedValueOnce("/cases/demo")
      .mockResolvedValueOnce("/outside/secret.txt")

    await expect(assertWithinCase("/cases/demo/link.txt", "/cases/demo")).rejects.toThrow("路径越权")
  })

  it("uses preprocess_file for office-like extensions", async () => {
    mocks.preprocessFile.mockResolvedValue("preprocessed")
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
    ).resolves.toContain("preprocessed")

    expect(mocks.preprocessFile).toHaveBeenCalledWith("/cases/demo/materials/contract.pdf")
    expect(mocks.readFile).not.toHaveBeenCalled()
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
})
