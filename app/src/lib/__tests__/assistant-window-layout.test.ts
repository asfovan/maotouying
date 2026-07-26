import { describe, expect, it } from "vitest"
import {
  ASSISTANT_HISTORY_SIDEBAR_MAX_WIDTH,
  ASSISTANT_HISTORY_SIDEBAR_MIN_WIDTH,
  DEFAULT_ASSISTANT_WINDOW_LAYOUT_STATE,
  normalizeAssistantWindowLayoutState,
  resolveAssistantHistorySidebarCollapsed,
} from "@/lib/assistant-window-layout"

describe("assistant window layout", () => {
  it("uses defaults for missing or invalid values", () => {
    expect(normalizeAssistantWindowLayoutState(null)).toEqual(
      DEFAULT_ASSISTANT_WINDOW_LAYOUT_STATE,
    )
    expect(normalizeAssistantWindowLayoutState({
      historySidebarWidth: Number.NaN,
      historySidebarCollapsed: "yes",
    })).toEqual(DEFAULT_ASSISTANT_WINDOW_LAYOUT_STATE)
  })

  it("rounds and clamps the history sidebar width", () => {
    expect(normalizeAssistantWindowLayoutState({
      historySidebarWidth: ASSISTANT_HISTORY_SIDEBAR_MIN_WIDTH - 40,
    }).historySidebarWidth).toBe(ASSISTANT_HISTORY_SIDEBAR_MIN_WIDTH)
    expect(normalizeAssistantWindowLayoutState({
      historySidebarWidth: ASSISTANT_HISTORY_SIDEBAR_MAX_WIDTH + 40,
    }).historySidebarWidth).toBe(ASSISTANT_HISTORY_SIDEBAR_MAX_WIDTH)
    expect(normalizeAssistantWindowLayoutState({
      historySidebarWidth: 247.6,
    }).historySidebarWidth).toBe(248)
  })

  it("restores a valid width and collapsed state", () => {
    expect(normalizeAssistantWindowLayoutState({
      version: 99,
      historySidebarWidth: 264,
      historySidebarCollapsed: true,
    })).toEqual({
      version: 1,
      historySidebarWidth: 264,
      historySidebarCollapsed: true,
    })
  })

  it("uses the live panel state after switching between window modes", () => {
    expect(resolveAssistantHistorySidebarCollapsed(false, true)).toBe(true)
    expect(resolveAssistantHistorySidebarCollapsed(true, false)).toBe(false)
    expect(resolveAssistantHistorySidebarCollapsed(true, undefined)).toBe(true)
  })
})
