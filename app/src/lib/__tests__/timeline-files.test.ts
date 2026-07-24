import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  copyFile: vi.fn(),
  createDirectory: vi.fn(),
  deleteFile: vi.fn(),
  fileExists: vi.fn(),
  getFileFingerprint: vi.fn(),
  listDirectory: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  copyFile: mocks.copyFile,
  createDirectory: mocks.createDirectory,
  deleteFile: mocks.deleteFile,
  fileExists: mocks.fileExists,
  getFileFingerprint: mocks.getFileFingerprint,
  listDirectory: mocks.listDirectory,
}))

import {
  deleteTimelineWorkspaceFile,
  ensureTimelineWorkspaceFile,
} from "@/lib/timeline-files"

const sourceFingerprint = {
  sizeBytes: 100,
  modifiedNs: "1",
  sha256: "1234567890abcdef",
}

describe("timeline workspace files", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.createDirectory.mockResolvedValue(undefined)
    mocks.copyFile.mockResolvedValue(undefined)
    mocks.deleteFile.mockResolvedValue(undefined)
  })

  it("reuses a same-name file with identical content", async () => {
    mocks.fileExists.mockResolvedValue(true)
    mocks.getFileFingerprint
      .mockResolvedValueOnce(sourceFingerprint)
      .mockResolvedValueOnce({ ...sourceFingerprint, modifiedNs: "2" })

    await expect(ensureTimelineWorkspaceFile(
      "/cases/demo",
      "/cases/demo/materials/a.pdf",
    )).resolves.toEqual({
      absolutePath: "/cases/demo/timeline/a.pdf",
      relativePath: "timeline/a.pdf",
      reused: true,
    })
    expect(mocks.copyFile).not.toHaveBeenCalled()
  })

  it("uses a stable hash suffix for different same-name content", async () => {
    mocks.fileExists
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
    mocks.getFileFingerprint
      .mockResolvedValueOnce(sourceFingerprint)
      .mockResolvedValueOnce({ ...sourceFingerprint, sha256: "different" })

    await expect(ensureTimelineWorkspaceFile(
      "/cases/demo",
      "/cases/demo/materials/a.pdf",
    )).resolves.toEqual({
      absolutePath: "/cases/demo/timeline/a-12345678.pdf",
      relativePath: "timeline/a-12345678.pdf",
      reused: false,
    })
    expect(mocks.copyFile).toHaveBeenCalledWith(
      "/cases/demo/materials/a.pdf",
      "/cases/demo/timeline/a-12345678.pdf",
    )
  })

  it("never overwrites an existing file when all deterministic names conflict", async () => {
    mocks.fileExists.mockResolvedValue(true)
    mocks.getFileFingerprint
      .mockResolvedValueOnce(sourceFingerprint)
      .mockResolvedValue({ ...sourceFingerprint, sha256: "different" })

    await expect(ensureTimelineWorkspaceFile(
      "/cases/demo",
      "/cases/demo/materials/a.pdf",
    )).rejects.toThrow("无法安全生成新副本")
    expect(mocks.copyFile).not.toHaveBeenCalled()
  })

  it("refuses to delete files outside timeline", async () => {
    await expect(deleteTimelineWorkspaceFile(
      "/cases/demo",
      "/cases/demo/materials/a.pdf",
    )).rejects.toThrow("只能删除时间线文件目录中的文件")
    expect(mocks.deleteFile).not.toHaveBeenCalled()
  })
})
