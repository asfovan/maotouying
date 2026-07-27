import { describe, expect, it } from "vitest"
import {
  ASSISTANT_TAB_ID,
  OVERVIEW_TAB_ID,
  createWorkspaceFileTab,
  normalizePanelLayoutState,
  normalizeWorkspaceSession,
  selectAdjacentWorkspaceTabId,
} from "@/lib/workspace-session"
import type { WorkspaceTab } from "@/types/workspace"

describe("workspace session", () => {
  it("deduplicates singleton views and normalized absolute file paths", async () => {
    const session = await normalizeWorkspaceSession({
      version: 1,
      activeTabId: "legacy-file-b",
      tabs: [
        { id: "overview-copy", type: "view", view: "overview" },
        { id: "search-a", type: "view", view: "search" },
        { id: "search-b", type: "view", view: "search" },
        { id: "legacy-file-a", type: "file", path: "C:\\Cases\\Demo\\drafts\\memo.md" },
        { id: "legacy-file-b", type: "file", path: "c:/cases/demo/drafts/memo.md" },
      ],
    }, async () => true)

    expect(session.panes[0]?.tabs.map((tab) => tab.id)).toEqual([
      ASSISTANT_TAB_ID,
      "view:search",
      "file:c:/cases/demo/drafts/memo.md",
    ])
    expect(session.panes[0]?.activeTabId).toBe("file:c:/cases/demo/drafts/memo.md")
  })

  it("removes missing and invalid files and falls back to the pinned assistant", async () => {
    const session = await normalizeWorkspaceSession({
      version: 1,
      activeTabId: "missing",
      tabs: [
        { id: "relative", type: "file", path: "drafts/relative.md" },
        { id: "missing", type: "file", path: "/cases/demo/drafts/missing.md" },
        { id: "present", type: "file", path: "/cases/demo/drafts/present.md" },
      ],
    }, (path) => path.endsWith("present.md"))

    expect(session.panes[0]?.tabs).toHaveLength(2)
    expect(session.panes[0]?.tabs[1]).toMatchObject({
      type: "file",
      path: "/cases/demo/drafts/present.md",
    })
    expect(session.panes[0]?.activeTabId).toBe(ASSISTANT_TAB_ID)
  })

  it("selects the right neighbor first, then the left neighbor", () => {
    const fileA = createWorkspaceFileTab("/cases/demo/a.md")!
    const fileB = createWorkspaceFileTab("/cases/demo/b.md")!
    const tabs: WorkspaceTab[] = [
      { id: ASSISTANT_TAB_ID, type: "view", view: "assistant", title: "AI 助手", closable: false },
      fileA,
      fileB,
    ]

    expect(selectAdjacentWorkspaceTabId(tabs, fileA.id)).toBe(fileB.id)
    expect(selectAdjacentWorkspaceTabId(tabs, fileB.id)).toBe(fileA.id)
  })

  it("keeps a user-opened overview as a closable tab", async () => {
    const session = await normalizeWorkspaceSession({
      version: 1,
      activeTabId: OVERVIEW_TAB_ID,
      tabs: [
        { id: OVERVIEW_TAB_ID, type: "view", view: "overview", closable: true },
      ],
    }, async () => true)

    expect(session.panes[0]?.tabs.map((tab) => tab.id)).toEqual([
      ASSISTANT_TAB_ID,
      OVERVIEW_TAB_ID,
    ])
    expect(session.panes[0]?.activeTabId).toBe(OVERVIEW_TAB_ID)
    expect(session.panes[0]?.tabs[1]).toMatchObject({ closable: true })
  })

  it("restores two panes, deduplicates the assistant globally, and normalizes the ratio", async () => {
    const session = await normalizeWorkspaceSession({
      version: 2,
      panes: [
        {
          id: "legacy-left",
          activeTabId: "view:assistant",
          tabs: [
            { id: "view:assistant", type: "view", view: "assistant" },
            { id: "left-file", type: "file", path: "/cases/demo/drafts/left.md" },
          ],
        },
        {
          id: "legacy-right",
          activeTabId: "assistant-copy",
          tabs: [
            { id: "assistant-copy", type: "view", view: "assistant" },
            { id: "view:search", type: "view", view: "search" },
          ],
        },
      ],
      focusedPaneId: "secondary",
      splitLayout: { primary: 2, secondary: 3 },
    }, async () => true)

    expect(session.panes).toHaveLength(2)
    expect(session.panes[0]?.id).toBe("primary")
    expect(session.panes[1]?.id).toBe("secondary")
    expect(session.panes.flatMap((pane) => pane.tabs)
      .filter((tab) => tab.id === ASSISTANT_TAB_ID)).toHaveLength(1)
    expect(session.panes[1]?.activeTabId).toBe("view:search")
    expect(session.focusedPaneId).toBe("secondary")
    expect(session.splitLayout).toEqual({ primary: 40, secondary: 60 })
  })

  it("promotes the surviving pane and falls back to a 50/50 split for invalid ratios", async () => {
    const promoted = await normalizeWorkspaceSession({
      version: 2,
      panes: [
        { tabs: [{ type: "file", path: "/cases/demo/missing.md" }] },
        { activeTabId: "view:search", tabs: [{ type: "view", view: "search" }] },
      ],
      focusedPaneId: "secondary",
      splitLayout: { primary: -1, secondary: 101 },
    }, (path) => !path.endsWith("missing.md"))

    expect(promoted.panes).toHaveLength(1)
    expect(promoted.panes[0]?.id).toBe("primary")
    expect(promoted.panes[0]?.tabs.map((tab) => tab.id)).toEqual([
      ASSISTANT_TAB_ID,
      "view:search",
    ])
    expect(promoted.focusedPaneId).toBe("primary")
    expect(promoted.splitLayout).toBeNull()

    const split = await normalizeWorkspaceSession({
      version: 2,
      panes: [
        { activeTabId: "view:assistant", tabs: [{ type: "view", view: "assistant" }] },
        { activeTabId: "view:search", tabs: [{ type: "view", view: "search" }] },
      ],
      splitLayout: { primary: 0, secondary: 0 },
    }, async () => true)

    expect(split.splitLayout).toEqual({ primary: 50, secondary: 50 })
  })

  it("normalizes panel percentages and rejects invalid layouts", () => {
    expect(normalizePanelLayoutState({
      layout: { left: 2, center: 5, right: 3 },
      leftCollapsed: true,
      rightCollapsed: false,
    })).toEqual({
      version: 1,
      layout: { left: 20, center: 50, right: 30 },
      leftCollapsed: true,
      rightCollapsed: false,
    })

    expect(normalizePanelLayoutState({
      layout: { left: -1, center: 80, right: 21 },
    }).layout).toBeNull()
  })
})
