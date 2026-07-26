export const ASSISTANT_HISTORY_SIDEBAR_DEFAULT_WIDTH = 208
export const ASSISTANT_HISTORY_SIDEBAR_MIN_WIDTH = 180
export const ASSISTANT_HISTORY_SIDEBAR_MAX_WIDTH = 360

export interface AssistantWindowLayoutState {
  version: 1
  historySidebarWidth: number
  historySidebarCollapsed: boolean
}

export const DEFAULT_ASSISTANT_WINDOW_LAYOUT_STATE: AssistantWindowLayoutState = {
  version: 1,
  historySidebarWidth: ASSISTANT_HISTORY_SIDEBAR_DEFAULT_WIDTH,
  historySidebarCollapsed: false,
}

export function resolveAssistantHistorySidebarCollapsed(
  configuredCollapsed: boolean,
  panelCollapsed: boolean | undefined,
): boolean {
  return panelCollapsed ?? configuredCollapsed
}

export function normalizeAssistantWindowLayoutState(
  raw: unknown,
): AssistantWindowLayoutState {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_ASSISTANT_WINDOW_LAYOUT_STATE }
  }

  const candidate = raw as Record<string, unknown>
  const rawWidth = candidate.historySidebarWidth
  const historySidebarWidth = typeof rawWidth === "number" && Number.isFinite(rawWidth)
    ? Math.min(
        ASSISTANT_HISTORY_SIDEBAR_MAX_WIDTH,
        Math.max(ASSISTANT_HISTORY_SIDEBAR_MIN_WIDTH, Math.round(rawWidth)),
      )
    : ASSISTANT_HISTORY_SIDEBAR_DEFAULT_WIDTH

  return {
    version: 1,
    historySidebarWidth,
    historySidebarCollapsed: candidate.historySidebarCollapsed === true,
  }
}
