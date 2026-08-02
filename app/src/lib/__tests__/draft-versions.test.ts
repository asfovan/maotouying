import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createDirectory: vi.fn(),
  deleteFile: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  createDirectory: mocks.createDirectory,
  deleteFile: mocks.deleteFile,
  readFile: mocks.readFile,
  writeFile: mocks.writeFile,
}))

import { deleteVersion, saveVersion, saveVersionContent } from "@/lib/draft-versions"

describe("draft-versions", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.deleteFile.mockResolvedValue(undefined)
  })

  it("uses the next available numeric version id after deletions", async () => {
    const filePath = "/cases/demo/drafts/起诉状.md"
    const versionsMetaPath = "/cases/demo/drafts/.versions/起诉状.md/versions.json"

    mocks.readFile.mockImplementation(async (path: string) => {
      if (path === versionsMetaPath) {
        return JSON.stringify([
          { id: "v1", label: "第一稿", createdAt: "2026-04-20T10:00:00.000Z" },
          { id: "v3", label: "第三稿", createdAt: "2026-04-20T12:00:00.000Z" },
        ])
      }

      if (path === filePath) {
        return "# 最新草稿"
      }

      throw new Error(`Unexpected path: ${path}`)
    })

    await saveVersion(filePath, "第四稿")

    expect(mocks.createDirectory).toHaveBeenCalledWith("/cases/demo/drafts/.versions/起诉状.md")
    expect(mocks.writeFile).toHaveBeenCalledWith(
      "/cases/demo/drafts/.versions/起诉状.md/v4.md",
      "# 最新草稿",
    )
    expect(mocks.writeFile).toHaveBeenCalledWith(
      versionsMetaPath,
      expect.stringContaining('"id": "v4"'),
    )
  })

  it("keeps the original file extension for saved versions", async () => {
    const filePath = "/cases/demo/notes/会议纪要.txt"
    const versionsMetaPath = "/cases/demo/notes/.versions/会议纪要.txt/versions.json"

    mocks.readFile.mockImplementation(async (path: string) => {
      if (path === versionsMetaPath) {
        return "[]"
      }

      if (path === filePath) {
        return "plain text note"
      }

      throw new Error(`Unexpected path: ${path}`)
    })

    await saveVersion(filePath, "初版")

    expect(mocks.writeFile).toHaveBeenCalledWith(
      "/cases/demo/notes/.versions/会议纪要.txt/v1.txt",
      "plain text note",
    )
  })

  it("stores generated content directly in version history", async () => {
    const filePath = "/cases/demo/drafts/起诉状-法宝超链.md"
    const versionsMetaPath = "/cases/demo/drafts/.versions/起诉状-法宝超链.md/versions.json"
    mocks.readFile.mockImplementation(async (path: string) => {
      if (path === versionsMetaPath) return "[]"
      throw new Error(`Unexpected path: ${path}`)
    })

    await saveVersionContent(filePath, "法宝超链 · 转换前", "转换前正文")

    expect(mocks.writeFile).toHaveBeenCalledWith(
      "/cases/demo/drafts/.versions/起诉状-法宝超链.md/v1.md",
      "转换前正文",
    )
  })

  it("deletes the physical version file together with its metadata entry", async () => {
    const filePath = "/cases/demo/drafts/起诉状.md"
    mocks.readFile.mockResolvedValue(JSON.stringify([
      { id: "v1", label: "第一稿", createdAt: "2026-04-20T10:00:00.000Z" },
      { id: "v2", label: "第二稿", createdAt: "2026-04-20T11:00:00.000Z" },
    ]))

    await deleteVersion(filePath, "v1")

    expect(mocks.writeFile).toHaveBeenCalledWith(
      "/cases/demo/drafts/.versions/起诉状.md/versions.json",
      expect.not.stringContaining('"id": "v1"'),
    )
    expect(mocks.deleteFile).toHaveBeenCalledWith(
      "/cases/demo/drafts/.versions/起诉状.md/v1.md",
    )
  })

  it("removes pruned physical files when retaining only the latest 50 versions", async () => {
    const filePath = "/cases/demo/drafts/起诉状.md"
    const versionsMetaPath = "/cases/demo/drafts/.versions/起诉状.md/versions.json"
    const versions = Array.from({ length: 50 }, (_, index) => ({
      id: `v${index + 1}`,
      label: `版本 ${index + 1}`,
      createdAt: "2026-04-20T10:00:00.000Z",
    }))
    mocks.readFile.mockImplementation(async (path: string) => {
      if (path === versionsMetaPath) {
        return JSON.stringify(versions)
      }
      if (path === filePath) {
        return "# 最新草稿"
      }
      throw new Error(`Unexpected path: ${path}`)
    })

    await saveVersion(filePath, "版本 51")

    expect(mocks.deleteFile).toHaveBeenCalledWith(
      "/cases/demo/drafts/.versions/起诉状.md/v1.md",
    )
    expect(mocks.writeFile).toHaveBeenCalledWith(
      versionsMetaPath,
      expect.stringContaining('"id": "v51"'),
    )
  })
})
