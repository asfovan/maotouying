import { describe, expect, it } from "vitest"
import {
  calculateWorkspaceTabOverflow,
  WORKSPACE_TAB_GAP,
  WORKSPACE_TAB_MIN_WIDTH,
} from "@/lib/workspace-tab-overflow"

const tabs = [
  { id: "view:assistant" },
  { id: "view:search" },
  { id: "file:a" },
  { id: "file:b" },
]

const naturalWidths = {
  "view:assistant": 160,
  "view:search": 140,
  "file:a": 180,
  "file:b": 220,
}

describe("workspace tab overflow", () => {
  it("compresses every tab down to the 96px boundary before overflowing", () => {
    const exactMinimumWidth = tabs.length * WORKSPACE_TAB_MIN_WIDTH
      + (tabs.length - 1) * WORKSPACE_TAB_GAP
    const layout = calculateWorkspaceTabOverflow({
      tabs,
      activeTabId: "view:assistant",
      availableWidth: exactMinimumWidth,
      naturalWidths,
    })

    expect(layout.visibleIds).toEqual(tabs.map((tab) => tab.id))
    expect(layout.overflowIds).toEqual([])
    expect(Object.values(layout.widths)).toHaveLength(tabs.length)
    for (const width of Object.values(layout.widths)) {
      expect(width).toBeCloseTo(WORKSPACE_TAB_MIN_WIDTH, 5)
    }
  })

  it("reports the actual badge count after capacity is exceeded", () => {
    const layout = calculateWorkspaceTabOverflow({
      tabs,
      activeTabId: "view:assistant",
      availableWidth: 236,
      naturalWidths,
    })

    expect(layout.visibleIds).toEqual(["view:assistant", "view:search"])
    expect(layout.overflowIds).toEqual(["file:a", "file:b"])
    expect(layout.overflowIds).toHaveLength(2)
  })

  it("promotes an active overflow tab by replacing the last visible tab", () => {
    const layout = calculateWorkspaceTabOverflow({
      tabs,
      activeTabId: "file:b",
      availableWidth: 236,
      naturalWidths,
    })

    expect(layout.visibleIds).toEqual(["view:assistant", "file:b"])
    expect(layout.overflowIds).toEqual(["view:search", "file:a"])
  })

  it("keeps the pinned assistant visible even when it is not first in a malformed input", () => {
    const reorderedTabs = [tabs[1], tabs[2], tabs[0], tabs[3]]
    const layout = calculateWorkspaceTabOverflow({
      tabs: reorderedTabs,
      activeTabId: "file:b",
      availableWidth: 236,
      naturalWidths,
    })

    expect(layout.visibleIds).toContain("view:assistant")
    expect(layout.visibleIds).toContain("file:b")
  })

  it("does not mutate or reorder the persisted tab array", () => {
    const originalOrder = tabs.map((tab) => tab.id)

    calculateWorkspaceTabOverflow({
      tabs,
      activeTabId: "file:b",
      availableWidth: 236,
      naturalWidths,
    })

    expect(tabs.map((tab) => tab.id)).toEqual(originalOrder)
  })
})
