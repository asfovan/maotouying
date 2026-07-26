import { describe, expect, it } from "vitest"
import {
  ASSISTANT_HISTORY_SIDEBAR_MAX_WIDTH,
  ASSISTANT_HISTORY_SIDEBAR_MIN_WIDTH,
  DEFAULT_ASSISTANT_LAYOUT_STATE,
  normalizeAssistantLayoutState,
  resolveAssistantHistorySidebarCollapsed,
} from "@/lib/assistant-layout"

describe("assistant layout", () => {
  it("uses defaults for missing or invalid values", () => {
    expect(normalizeAssistantLayoutState(null)).toEqual(
      DEFAULT_ASSISTANT_LAYOUT_STATE,
    )
    expect(normalizeAssistantLayoutState({
      historySidebarWidth: Number.NaN,
      historySidebarCollapsed: "yes",
    })).toEqual(DEFAULT_ASSISTANT_LAYOUT_STATE)
  })

  it("rounds and clamps the history sidebar width", () => {
    expect(normalizeAssistantLayoutState({
      historySidebarWidth: ASSISTANT_HISTORY_SIDEBAR_MIN_WIDTH - 40,
    }).historySidebarWidth).toBe(ASSISTANT_HISTORY_SIDEBAR_MIN_WIDTH)
    expect(normalizeAssistantLayoutState({
      historySidebarWidth: ASSISTANT_HISTORY_SIDEBAR_MAX_WIDTH + 40,
    }).historySidebarWidth).toBe(ASSISTANT_HISTORY_SIDEBAR_MAX_WIDTH)
    expect(normalizeAssistantLayoutState({
      historySidebarWidth: 247.6,
    }).historySidebarWidth).toBe(248)
  })

  it("restores a valid width and collapsed state", () => {
    expect(normalizeAssistantLayoutState({
      version: 99,
      historySidebarWidth: 264,
      historySidebarCollapsed: true,
    })).toEqual({
      version: 1,
      historySidebarWidth: 264,
      historySidebarCollapsed: true,
    })
  })

  it("prefers the live panel collapsed state when available", () => {
    expect(resolveAssistantHistorySidebarCollapsed(false, true)).toBe(true)
    expect(resolveAssistantHistorySidebarCollapsed(true, false)).toBe(false)
    expect(resolveAssistantHistorySidebarCollapsed(true, undefined)).toBe(true)
  })
})
