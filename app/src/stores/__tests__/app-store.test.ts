import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useAppStore } from "@/stores/app-store"
import { useEditorSessionStore } from "@/stores/editor-session-store"
import { workspaceEditorInstanceId } from "@/lib/workspace-session"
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
    useEditorSessionStore.setState({
      dirtyDocuments: {},
      dirtyOwners: {},
      editOwners: {},
      fileRevisions: {},
      documentSnapshots: {},
      versionHistoryRequests: {},
    })
    useAppStore.getState().setCurrentCase(caseA)
    useAppStore.getState().resetWorkspaceSession(caseA.path)
  })

  afterEach(() => {
    useEditorSessionStore.setState({
      dirtyDocuments: {},
      dirtyOwners: {},
      editOwners: {},
      fileRevisions: {},
      documentSnapshots: {},
      versionHistoryRequests: {},
    })
    vi.unstubAllGlobals()
  })

  function markDirty(filePath: string, paneId: "primary" | "secondary" = "primary") {
    const tabId = `file:${filePath}`
    useEditorSessionStore.getState().markDirty({
      casePath: caseA.path,
      filePath,
      ownerId: workspaceEditorInstanceId(paneId, tabId),
    })
  }

  it("does not add or activate another tab when discarding dirty edits is cancelled", () => {
    expect(useAppStore.getState().openFileTab(fileA.path)).toBe(true)
    markDirty(fileA.path)
    const confirm = vi.fn().mockReturnValue(false)
    vi.stubGlobal("window", { confirm })

    expect(useAppStore.getState().openFileTab(fileB.path)).toBe(false)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(useAppStore.getState().workspacePanes[0]?.tabs.map((tab) => tab.id)).toEqual([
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
      "primary",
      "file:/cases/demo/materials/材料A.pdf",
    )).toBe(true)

    expect(useAppStore.getState().selectedFile).toBe(fileA.path)
  })

  it("closes every closable tab and activates the fixed assistant", () => {
    expect(useAppStore.getState().openWorkspaceView("search")).toBe(true)
    expect(useAppStore.getState().openFileTab(fileA.path)).toBe(true)
    expect(useAppStore.getState().openFileTab(fileB.path)).toBe(true)

    expect(useAppStore.getState().closeAllWorkspaceTabs("primary")).toBe(true)

    expect(useAppStore.getState().workspacePanes[0]?.tabs.map((tab) => tab.id)).toEqual([
      "view:assistant",
    ])
    expect(useAppStore.getState().activeWorkspaceTabId).toBe("view:assistant")
    expect(useAppStore.getState().activeView).toBe("assistant")
  })

  it("does nothing when there are no closable tabs", () => {
    const before = useAppStore.getState()

    expect(useAppStore.getState().closeAllWorkspaceTabs("primary")).toBe(false)
    expect(useAppStore.getState().workspacePanes).toBe(before.workspacePanes)
    expect(useAppStore.getState().activeWorkspaceTabId).toBe(before.activeWorkspaceTabId)
  })

  it("keeps tabs, active state, and dirty documents unchanged when close-all is cancelled", () => {
    expect(useAppStore.getState().openFileTab(fileA.path)).toBe(true)
    expect(useAppStore.getState().openFileTab(fileB.path)).toBe(true)
    markDirty(fileA.path)
    markDirty(fileB.path)
    const confirm = vi.fn().mockReturnValue(false)
    vi.stubGlobal("window", { confirm })
    const before = useAppStore.getState()
    const dirtyBefore = useEditorSessionStore.getState().dirtyDocuments

    expect(useAppStore.getState().closeAllWorkspaceTabs("primary")).toBe(false)

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(useAppStore.getState().workspacePanes).toBe(before.workspacePanes)
    expect(useAppStore.getState().activeWorkspaceTabId).toBe(before.activeWorkspaceTabId)
    expect(useEditorSessionStore.getState().dirtyDocuments).toBe(dirtyBefore)
  })

  it("confirms dirty files once, clears them together, and then closes all tabs", () => {
    expect(useAppStore.getState().openFileTab(fileA.path)).toBe(true)
    expect(useAppStore.getState().openFileTab(fileB.path)).toBe(true)
    markDirty(fileA.path)
    markDirty(fileB.path)
    const confirm = vi.fn().mockReturnValue(true)
    vi.stubGlobal("window", { confirm })

    expect(useAppStore.getState().closeAllWorkspaceTabs("primary")).toBe(true)

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(useEditorSessionStore.getState().dirtyDocuments).toEqual({})
    expect(useAppStore.getState().workspacePanes[0]?.tabs.map((tab) => tab.id)).toEqual([
      "view:assistant",
    ])
    expect(useAppStore.getState().activeWorkspaceTabId).toBe("view:assistant")
  })

  it("keeps the split action disabled while the assistant is active", () => {
    expect(useAppStore.getState().splitWorkspace()).toBe(false)
    expect(useAppStore.getState().workspacePanes).toHaveLength(1)
    expect(useAppStore.getState().workspaceSplitLayout).toBeNull()
  })

  it("moves the active non-assistant tab into the focused pane used for the new left split", () => {
    expect(useAppStore.getState().openWorkspaceView("search")).toBe(true)

    expect(useAppStore.getState().splitWorkspace()).toBe(true)
    const state = useAppStore.getState()
    expect(state.workspacePanes).toHaveLength(2)
    expect(state.workspacePanes[0]?.tabs.map((tab) => tab.id)).toEqual(["view:assistant"])
    expect(state.workspacePanes[0]?.activeTabId).toBe("view:assistant")
    expect(state.workspacePanes[1]?.tabs.map((tab) => tab.id)).toEqual(["view:search"])
    expect(state.workspacePanes.flatMap((pane) => pane.tabs)
      .filter((tab) => tab.id === "view:search")).toHaveLength(1)
    expect(state.focusedWorkspacePaneId).toBe("secondary")
    expect(state.workspaceSplitLayout).toEqual({ primary: 50, secondary: 50 })
    expect(useAppStore.getState().splitWorkspace()).toBe(false)
  })

  it("reorders tabs in one pane and moves tabs across panes", () => {
    expect(useAppStore.getState().openWorkspaceView("search")).toBe(true)
    expect(useAppStore.getState().openFileTab(fileA.path)).toBe(true)
    const fileTabId = `file:${fileA.path}`

    expect(useAppStore.getState().moveWorkspaceTab(
      "primary",
      "primary",
      fileTabId,
      "view:assistant",
    )).toBe(true)
    expect(useAppStore.getState().workspacePanes[0]?.tabs.map((tab) => tab.id)).toEqual([
      fileTabId,
      "view:assistant",
      "view:search",
    ])

    expect(useAppStore.getState().splitWorkspace()).toBe(true)
    expect(useAppStore.getState().moveWorkspaceTab(
      "primary",
      "secondary",
      "view:assistant",
      fileTabId,
    )).toBe(true)

    const state = useAppStore.getState()
    expect(state.workspacePanes[0]?.tabs.map((tab) => tab.id)).toEqual(["view:search"])
    expect(state.workspacePanes[1]?.tabs.map((tab) => tab.id)).toEqual([
      "view:assistant",
      fileTabId,
    ])
    expect(state.workspacePanes.flatMap((pane) => pane.tabs)
      .filter((tab) => tab.id === fileTabId)).toHaveLength(1)
    expect(state.focusedWorkspacePaneId).toBe("secondary")
  })

  it("cancels splitting an active dirty file without changing the workspace", () => {
    expect(useAppStore.getState().openFileTab(fileA.path)).toBe(true)
    markDirty(fileA.path)
    const confirm = vi.fn().mockReturnValue(false)
    vi.stubGlobal("window", { confirm })
    const before = useAppStore.getState().workspacePanes

    expect(useAppStore.getState().splitWorkspace()).toBe(false)

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(useAppStore.getState().workspacePanes).toBe(before)
  })

  it("discards confirmed dirty edits before moving a file into the second pane", () => {
    expect(useAppStore.getState().openFileTab(fileA.path)).toBe(true)
    markDirty(fileA.path)
    const confirm = vi.fn().mockReturnValue(true)
    vi.stubGlobal("window", { confirm })
    const fileTabId = `file:${fileA.path}`

    expect(useAppStore.getState().splitWorkspace()).toBe(true)

    const state = useAppStore.getState()
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(useEditorSessionStore.getState().dirtyDocuments).toEqual({})
    expect(state.workspacePanes[0]?.tabs.map((tab) => tab.id)).toEqual(["view:assistant"])
    expect(state.workspacePanes[1]?.tabs.map((tab) => tab.id)).toEqual([fileTabId])
  })

  it("closes an empty pane and promotes the survivor to the primary pane", () => {
    expect(useAppStore.getState().openWorkspaceView("search")).toBe(true)
    expect(useAppStore.getState().splitWorkspace()).toBe(true)

    expect(useAppStore.getState().closeWorkspaceTab("secondary", "view:search")).toBe(true)

    const state = useAppStore.getState()
    expect(state.workspacePanes).toHaveLength(1)
    expect(state.workspacePanes[0]?.id).toBe("primary")
    expect(state.workspacePanes[0]?.tabs.map((tab) => tab.id)).toEqual(["view:assistant"])
    expect(state.focusedWorkspacePaneId).toBe("primary")
    expect(state.workspaceSplitLayout).toBeNull()
  })

  it("rehomes the singleton assistant and collapses its emptied split pane", () => {
    expect(useAppStore.getState().openWorkspaceView("search")).toBe(true)
    expect(useAppStore.getState().splitWorkspace()).toBe(true)

    expect(useAppStore.getState().closeWorkspaceTab("primary", "view:assistant")).toBe(true)

    const state = useAppStore.getState()
    expect(state.workspacePanes).toHaveLength(1)
    expect(state.workspacePanes[0]?.id).toBe("primary")
    expect(state.workspacePanes[0]?.tabs.map((tab) => tab.id)).toEqual([
      "view:search",
      "view:assistant",
    ])
    expect(state.workspaceSplitLayout).toBeNull()
    expect(state.workspacePanes.flatMap((pane) => pane.tabs)
      .filter((tab) => tab.id === "view:assistant")).toHaveLength(1)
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
