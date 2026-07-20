import { describe, expect, it } from "vitest"
import {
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

    expect(session.tabs.map((tab) => tab.id)).toEqual([
      OVERVIEW_TAB_ID,
      "view:search",
      "file:c:/cases/demo/drafts/memo.md",
    ])
    expect(session.activeTabId).toBe("file:c:/cases/demo/drafts/memo.md")
  })

  it("removes missing and invalid files and falls back to overview", async () => {
    const session = await normalizeWorkspaceSession({
      version: 1,
      activeTabId: "missing",
      tabs: [
        { id: "relative", type: "file", path: "drafts/relative.md" },
        { id: "missing", type: "file", path: "/cases/demo/drafts/missing.md" },
        { id: "present", type: "file", path: "/cases/demo/drafts/present.md" },
      ],
    }, (path) => path.endsWith("present.md"))

    expect(session.tabs).toHaveLength(2)
    expect(session.tabs[1]).toMatchObject({
      type: "file",
      path: "/cases/demo/drafts/present.md",
    })
    expect(session.activeTabId).toBe(OVERVIEW_TAB_ID)
  })

  it("selects the right neighbor first, then the left neighbor", () => {
    const fileA = createWorkspaceFileTab("/cases/demo/a.md")!
    const fileB = createWorkspaceFileTab("/cases/demo/b.md")!
    const tabs: WorkspaceTab[] = [
      { id: OVERVIEW_TAB_ID, type: "view", view: "overview", title: "案件总览", closable: false },
      fileA,
      fileB,
    ]

    expect(selectAdjacentWorkspaceTabId(tabs, fileA.id)).toBe(fileB.id)
    expect(selectAdjacentWorkspaceTabId(tabs, fileB.id)).toBe(fileA.id)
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
