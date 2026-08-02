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
import {
  editorDocumentKey,
  getDirtyDocuments,
  useEditorSessionStore,
} from "@/stores/editor-session-store"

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
    useEditorSessionStore.setState({
      dirtyDocuments: {},
      dirtyOwners: {},
      editOwners: {},
      fileRevisions: {},
      documentSnapshots: {},
      versionHistoryRequests: {},
    })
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

  it("tracks dirty ownership per editor while counting each file once", () => {
    const store = useEditorSessionStore.getState()
    store.markDirty({
      casePath: "/cases/demo",
      filePath: "/cases/demo/drafts/a.md",
      ownerId: "primary:file-a",
    })
    store.markDirty({
      casePath: "/cases/demo",
      filePath: "/cases/demo/drafts/a.md",
      ownerId: "secondary:file-a",
    })

    expect(getDirtyDocuments()).toHaveLength(1)
    expect(getDirtyDocuments({ ownerId: "primary:file-a" })).toHaveLength(1)

    useEditorSessionStore.getState().clearDirty(
      "/cases/demo",
      "/cases/demo/drafts/a.md",
      "primary:file-a",
    )
    expect(getDirtyDocuments()).toHaveLength(1)
    expect(getDirtyDocuments({ ownerId: "primary:file-a" })).toHaveLength(0)

    useEditorSessionStore.getState().clearDirty(
      "/cases/demo",
      "/cases/demo/drafts/a.md",
      "secondary:file-a",
    )
    expect(getDirtyDocuments()).toHaveLength(0)
  })

  it("allows only one editor owner and releases the lock explicitly", () => {
    const store = useEditorSessionStore.getState()
    const document = {
      casePath: "/cases/demo",
      filePath: "/cases/demo/drafts/a.md",
    }

    expect(store.claimEdit({ ...document, ownerId: "primary:file-a" })).toBe(true)
    expect(useEditorSessionStore.getState().claimEdit({
      ...document,
      ownerId: "secondary:file-a",
    })).toBe(false)

    useEditorSessionStore.getState().releaseEdit(
      document.casePath,
      document.filePath,
      "secondary:file-a",
    )
    expect(useEditorSessionStore.getState().claimEdit({
      ...document,
      ownerId: "secondary:file-a",
    })).toBe(false)

    useEditorSessionStore.getState().releaseEdit(
      document.casePath,
      document.filePath,
      "primary:file-a",
    )
    expect(useEditorSessionStore.getState().claimEdit({
      ...document,
      ownerId: "secondary:file-a",
    })).toBe(true)
  })

  it("publishes monotonically increasing file revisions with the saving owner", () => {
    const store = useEditorSessionStore.getState()
    const casePath = "/cases/demo"
    const filePath = "/cases/demo/drafts/a.md"

    store.publishFileRevision(casePath, filePath, "primary:file-a")
    useEditorSessionStore.getState().publishFileRevision(
      casePath,
      filePath,
      "secondary:file-a",
    )

    expect(Object.values(useEditorSessionStore.getState().fileRevisions)).toEqual([{
      revision: 2,
      publisherId: "secondary:file-a",
    }])
  })

  it("requests and consumes version history for a normalized document path", () => {
    const store = useEditorSessionStore.getState()
    const casePath = "E:\\cases\\demo\\"
    const filePath = "E:\\cases\\demo\\drafts\\a.md"
    const key = editorDocumentKey("E:/cases/demo", "E:/cases/demo/drafts/a.md")

    store.requestVersionHistory(casePath, filePath)
    const request = useEditorSessionStore.getState().versionHistoryRequests[key]

    expect(request).toBe(1)
    useEditorSessionStore.getState().consumeVersionHistoryRequest(
      "E:/cases/demo",
      "E:/cases/demo/drafts/a.md",
      request,
    )
    expect(useEditorSessionStore.getState().versionHistoryRequests[key]).toBeUndefined()
  })

  it("does not consume a newer version history request with a stale token", () => {
    const store = useEditorSessionStore.getState()
    const casePath = "/cases/demo"
    const filePath = "/cases/demo/drafts/a.md"
    const key = editorDocumentKey(casePath, filePath)

    store.requestVersionHistory(casePath, filePath)
    const staleRequest = useEditorSessionStore.getState().versionHistoryRequests[key]
    useEditorSessionStore.getState().requestVersionHistory(casePath, filePath)
    useEditorSessionStore.getState().consumeVersionHistoryRequest(
      casePath,
      filePath,
      staleRequest,
    )

    expect(useEditorSessionStore.getState().versionHistoryRequests[key]).toBe(2)
  })
})
