import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  getFileFingerprint: vi.fn(),
  readFile: vi.fn(),
  invoke: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  getFileFingerprint: mocks.getFileFingerprint,
  readFile: mocks.readFile,
}))

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
}))

import { readStableTextFile } from "@/lib/editor-file-session"
import { getDirtyDocuments, useEditorSessionStore } from "@/stores/editor-session-store"

function fingerprint(version: number) {
  return {
    sizeBytes: version,
    modifiedNs: String(version),
    sha256: String(version).repeat(64),
  }
}

describe("editor file sessions", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.invoke.mockResolvedValue(undefined)
    useEditorSessionStore.setState({ dirtyDocuments: {} })
  })

  it("retries a read once when the source changes during loading", async () => {
    mocks.getFileFingerprint
      .mockResolvedValueOnce(fingerprint(1))
      .mockResolvedValueOnce(fingerprint(2))
      .mockResolvedValueOnce(fingerprint(3))
      .mockResolvedValueOnce(fingerprint(3))
    mocks.readFile
      .mockResolvedValueOnce("unstable")
      .mockResolvedValueOnce("stable")

    await expect(readStableTextFile("/cases/demo/drafts/a.md")).resolves.toEqual({
      content: "stable",
      fingerprint: fingerprint(3),
    })
    expect(mocks.readFile).toHaveBeenCalledTimes(2)
  })

  it("rejects a file that keeps changing instead of opening a stale snapshot", async () => {
    mocks.getFileFingerprint
      .mockResolvedValueOnce(fingerprint(1))
      .mockResolvedValueOnce(fingerprint(2))
      .mockResolvedValueOnce(fingerprint(3))
      .mockResolvedValueOnce(fingerprint(4))
    mocks.readFile.mockResolvedValue("changing")

    await expect(readStableTextFile("/cases/demo/drafts/a.md"))
      .rejects.toMatchObject({ code: "FILE_CONFLICT" })
  })

  it("tracks dirty documents by normalized case and file path", () => {
    const store = useEditorSessionStore.getState()
    store.markDirty({
      casePath: "E:\\cases\\demo\\",
      filePath: "E:\\cases\\demo\\drafts\\a.md",
    })
    store.markDirty({
      casePath: "E:/cases/demo",
      filePath: "E:/cases/demo/drafts/a.md",
    })
    store.markDirty({
      casePath: "E:/cases/other",
      filePath: "E:/cases/other/drafts/b.md",
    })

    expect(getDirtyDocuments()).toHaveLength(2)
    useEditorSessionStore.getState().clearMatching({ casePath: "E:/cases/demo" })
    expect(getDirtyDocuments()).toEqual([
      {
        casePath: "E:/cases/other",
        filePath: "E:/cases/other/drafts/b.md",
      },
    ])
    expect(mocks.invoke).toHaveBeenLastCalledWith("set_unsaved_document_count", { count: 1 })
  })
})
