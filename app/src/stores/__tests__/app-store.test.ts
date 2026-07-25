import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useAppStore } from "@/stores/app-store"
import { useEditorSessionStore } from "@/stores/editor-session-store"
import type { MessageReference } from "@/stores/chat-store"
import type { Case } from "@/types/case"

const fileA: MessageReference = {
  title: "材料A.pdf",
  path: "/cases/demo/materials/材料A.pdf",
  kind: "file",
}

const fileB: MessageReference = {
  title: "材料B.pdf",
  path: "/cases/demo/materials/材料B.pdf",
  kind: "file",
}

const caseA: Case = {
  name: "案件 A",
  path: "/cases/demo",
  createdAt: "2026-07-16T00:00:00.000Z",
}

const caseB: Case = {
  name: "案件 B",
  path: "/cases/other",
  createdAt: "2026-07-16T00:00:00.000Z",
}

describe("app-store chat mention selection", () => {
  beforeEach(() => {
    useAppStore.setState({
      currentCase: null,
      pendingChatMentions: [],
      chatMentionMultiSelect: false,
    })
  })

  it("replaces the pending mention with the latest item in single-select mode", () => {
    useAppStore.getState().addPendingChatMention(fileA)
    useAppStore.getState().addPendingChatMention(fileB)

    expect(useAppStore.getState().pendingChatMentions).toEqual([fileB])
  })

  it("appends unique pending mentions in multi-select mode", () => {
    useAppStore.getState().setChatMentionMultiSelect(true)
    useAppStore.getState().addPendingChatMention(fileA)
    useAppStore.getState().addPendingChatMention(fileB)
    useAppStore.getState().addPendingChatMention(fileA)

    expect(useAppStore.getState().pendingChatMentions).toEqual([fileA, fileB])
  })

  it("keeps only the last pending mention when multi-select is turned off", () => {
    useAppStore.getState().setChatMentionMultiSelect(true)
    useAppStore.getState().addPendingChatMention(fileA)
    useAppStore.getState().addPendingChatMention(fileB)

    useAppStore.getState().setChatMentionMultiSelect(false)

    expect(useAppStore.getState().pendingChatMentions).toEqual([fileB])
  })

  it("keeps references in the same case and clears them only when switching cases", () => {
    useAppStore.getState().setCurrentCase(caseA)
    useAppStore.getState().addPendingChatMention(fileA)

    useAppStore.getState().setCurrentCase({ ...caseA, name: "案件 A（更新）" })
    expect(useAppStore.getState().pendingChatMentions).toEqual([fileA])

    useAppStore.getState().setCurrentCase(caseB)
    expect(useAppStore.getState().pendingChatMentions).toEqual([])
  })
})

describe("app-store workspace tabs", () => {
  beforeEach(() => {
    useEditorSessionStore.getState().clearMatching()
    useAppStore.getState().setCurrentCase(caseA)
    useAppStore.getState().resetWorkspaceSession(caseA.path)
  })

  afterEach(() => {
    useEditorSessionStore.getState().clearMatching()
    vi.unstubAllGlobals()
  })

  it("does not add or activate another tab when discarding dirty edits is cancelled", () => {
    expect(useAppStore.getState().openFileTab(fileA.path)).toBe(true)
    useEditorSessionStore.getState().markDirty({
      casePath: caseA.path,
      filePath: fileA.path,
    })
    const confirm = vi.fn().mockReturnValue(false)
    vi.stubGlobal("window", { confirm })

    expect(useAppStore.getState().openFileTab(fileB.path)).toBe(false)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(useAppStore.getState().workspaceTabs.map((tab) => tab.id)).toEqual([
      "view:assistant",
      "file:/cases/demo/materials/材料A.pdf",
    ])
    expect(useAppStore.getState().activeWorkspaceTabId).toBe(
      "file:/cases/demo/materials/材料A.pdf",
    )
  })

  it("keeps the selected case file in sync with the active file tab", () => {
    expect(useAppStore.getState().openFileTab(fileA.path)).toBe(true)
    expect(useAppStore.getState().openFileTab(fileB.path)).toBe(true)

    expect(useAppStore.getState().activateWorkspaceTab(
      "file:/cases/demo/materials/材料A.pdf",
    )).toBe(true)

    expect(useAppStore.getState().selectedFile).toBe(fileA.path)
  })

  it("closes every closable tab and activates the fixed assistant", () => {
    expect(useAppStore.getState().openWorkspaceView("search")).toBe(true)
    expect(useAppStore.getState().openFileTab(fileA.path)).toBe(true)
    expect(useAppStore.getState().openFileTab(fileB.path)).toBe(true)

    expect(useAppStore.getState().closeAllWorkspaceTabs()).toBe(true)

    expect(useAppStore.getState().workspaceTabs.map((tab) => tab.id)).toEqual([
      "view:assistant",
    ])
    expect(useAppStore.getState().activeWorkspaceTabId).toBe("view:assistant")
    expect(useAppStore.getState().activeView).toBe("assistant")
  })

  it("does nothing when there are no closable tabs", () => {
    const before = useAppStore.getState()

    expect(useAppStore.getState().closeAllWorkspaceTabs()).toBe(false)
    expect(useAppStore.getState().workspaceTabs).toBe(before.workspaceTabs)
    expect(useAppStore.getState().activeWorkspaceTabId).toBe(before.activeWorkspaceTabId)
  })

  it("keeps tabs, active state, and dirty documents unchanged when close-all is cancelled", () => {
    expect(useAppStore.getState().openFileTab(fileA.path)).toBe(true)
    expect(useAppStore.getState().openFileTab(fileB.path)).toBe(true)
    useEditorSessionStore.getState().markDirty({ casePath: caseA.path, filePath: fileA.path })
    useEditorSessionStore.getState().markDirty({ casePath: caseA.path, filePath: fileB.path })
    const confirm = vi.fn().mockReturnValue(false)
    vi.stubGlobal("window", { confirm })
    const before = useAppStore.getState()
    const dirtyBefore = useEditorSessionStore.getState().dirtyDocuments

    expect(useAppStore.getState().closeAllWorkspaceTabs()).toBe(false)

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(useAppStore.getState().workspaceTabs).toBe(before.workspaceTabs)
    expect(useAppStore.getState().activeWorkspaceTabId).toBe(before.activeWorkspaceTabId)
    expect(useEditorSessionStore.getState().dirtyDocuments).toBe(dirtyBefore)
  })

  it("confirms dirty files once, clears them together, and then closes all tabs", () => {
    expect(useAppStore.getState().openFileTab(fileA.path)).toBe(true)
    expect(useAppStore.getState().openFileTab(fileB.path)).toBe(true)
    useEditorSessionStore.getState().markDirty({ casePath: caseA.path, filePath: fileA.path })
    useEditorSessionStore.getState().markDirty({ casePath: caseA.path, filePath: fileB.path })
    const confirm = vi.fn().mockReturnValue(true)
    vi.stubGlobal("window", { confirm })

    expect(useAppStore.getState().closeAllWorkspaceTabs()).toBe(true)

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(useEditorSessionStore.getState().dirtyDocuments).toEqual({})
    expect(useAppStore.getState().workspaceTabs.map((tab) => tab.id)).toEqual([
      "view:assistant",
    ])
    expect(useAppStore.getState().activeWorkspaceTabId).toBe("view:assistant")
  })
})

describe("app-store settings dialog", () => {
  beforeEach(() => {
    useAppStore.setState({
      settingsDialogOpen: false,
      settingsSection: "llm",
      accountTab: "profile",
    })
  })

  it("opens account content inside the unified settings dialog", () => {
    useAppStore.getState().setAccountTab("membership")
    useAppStore.getState().setActiveView("account")

    expect(useAppStore.getState().settingsDialogOpen).toBe(true)
    expect(useAppStore.getState().settingsSection).toBe("account")
    expect(useAppStore.getState().accountTab).toBe("membership")
  })

  it("keeps the regular settings entry compatible", () => {
    useAppStore.getState().setActiveView("settings")

    expect(useAppStore.getState().settingsDialogOpen).toBe(true)
    expect(useAppStore.getState().settingsSection).toBe("llm")
  })
})
