import { getFileName, resolvePath } from "@/lib/path-utils"
import type {
  PanelLayoutPercentages,
  PanelLayoutState,
  WorkspaceFileTab,
  WorkspacePaneId,
  WorkspacePaneState,
  WorkspaceSession,
  WorkspaceSessionV2,
  WorkspaceSplitLayoutPercentages,
  WorkspaceTab,
  WorkspaceView,
  WorkspaceViewTab,
} from "@/types/workspace"

export const OVERVIEW_TAB_ID = "view:overview"
export const ASSISTANT_TAB_ID = "view:assistant"
export const PINNED_WORKSPACE_TAB_ID = ASSISTANT_TAB_ID

export const WORKSPACE_VIEW_TITLES: Record<WorkspaceView, string> = {
  overview: "案件总览",
  search: "搜索",
  "legal-search": "法律检索",
  assistant: "AI 助手",
  commands: "技能中心",
  workflows: "工作流",
  "ocr-cache": "OCR 预处理",
  notifications: "公告",
  evidence: "证据册",
  timeline: "时间线",
  "contract-review": "合同审查",
  "document-desensitization": "文档脱敏",
}

const WORKSPACE_VIEWS = new Set<WorkspaceView>(
  Object.keys(WORKSPACE_VIEW_TITLES) as WorkspaceView[],
)

export const DEFAULT_PANEL_LAYOUT_STATE: PanelLayoutState = {
  version: 1,
  layout: null,
  leftCollapsed: false,
  rightCollapsed: false,
}

export function createWorkspaceViewTab(view: WorkspaceView): WorkspaceViewTab {
  return {
    id: `view:${view}`,
    type: "view",
    view,
    title: WORKSPACE_VIEW_TITLES[view],
    closable: view !== "assistant",
  }
}

export function normalizeWorkspaceFilePath(path: string): string | null {
  const normalized = resolvePath(path.trim())
  const absolute =
    normalized.startsWith("/")
    || normalized.startsWith("//")
    || /^[A-Za-z]:\//.test(normalized)

  return absolute ? normalized : null
}

export function normalizeWorkspaceCasePath(path: string): string {
  const normalized = resolvePath(path.trim()).replace(/\/+$/, "")
  return /^[A-Za-z]:\//.test(normalized)
    ? normalized.toLocaleLowerCase("en-US")
    : normalized
}

function canonicalFilePath(path: string): string {
  return /^[A-Za-z]:\//.test(path) ? path.toLocaleLowerCase("en-US") : path
}

export function workspaceFileTabId(path: string): string | null {
  const normalized = normalizeWorkspaceFilePath(path)
  return normalized ? `file:${canonicalFilePath(normalized)}` : null
}

export function createWorkspaceFileTab(path: string): WorkspaceFileTab | null {
  const normalized = normalizeWorkspaceFilePath(path)
  if (!normalized) {
    return null
  }

  return {
    id: `file:${canonicalFilePath(normalized)}`,
    type: "file",
    path: normalized,
    title: getFileName(normalized),
    closable: true,
  }
}

export function createDefaultWorkspaceSession(): WorkspaceSessionV2 {
  const assistantTab = createWorkspaceViewTab("assistant")
  return {
    version: 2,
    panes: [{
      id: "primary",
      tabs: [assistantTab],
      activeTabId: assistantTab.id,
    }],
    focusedPaneId: "primary",
    splitLayout: null,
  }
}

export function workspaceEditorInstanceId(
  paneId: WorkspacePaneId,
  tabId: string,
): string {
  return `${paneId}:${tabId}`
}

export function selectAdjacentWorkspaceTabId(
  tabs: WorkspaceTab[],
  closingTabId: string,
): string {
  const closingIndex = tabs.findIndex((tab) => tab.id === closingTabId)
  if (closingIndex < 0) {
    return ASSISTANT_TAB_ID
  }

  return tabs[closingIndex + 1]?.id
    ?? tabs[closingIndex - 1]?.id
    ?? ASSISTANT_TAB_ID
}

function isWorkspaceView(value: unknown): value is WorkspaceView {
  return typeof value === "string" && WORKSPACE_VIEWS.has(value as WorkspaceView)
}

interface NormalizedPaneResult {
  pane: WorkspacePaneState | null
  hasAssistant: boolean
  activeTabRestored: boolean
}

async function normalizeWorkspacePane(
  rawPane: unknown,
  id: WorkspacePaneId,
  fileExists: (path: string) => boolean | Promise<boolean>,
  assistantAlreadyRestored: boolean,
): Promise<NormalizedPaneResult> {
  if (!rawPane || typeof rawPane !== "object") {
    return {
      pane: null,
      hasAssistant: assistantAlreadyRestored,
      activeTabRestored: false,
    }
  }

  const candidate = rawPane as Record<string, unknown>
  const rawTabs = Array.isArray(candidate.tabs) ? candidate.tabs : []
  const tabs: WorkspaceTab[] = []
  const seen = new Set<string>()
  const restoredIds = new Map<string, string>()
  let hasAssistant = assistantAlreadyRestored

  for (const rawTab of rawTabs) {
    if (!rawTab || typeof rawTab !== "object") {
      continue
    }

    const tab = rawTab as Record<string, unknown>
    if (tab.type === "view" && isWorkspaceView(tab.view)) {
      const legacyPinnedOverview = tab.view === "overview" && tab.closable !== true
      if (legacyPinnedOverview) {
        if (typeof tab.id === "string") {
          restoredIds.set(tab.id, ASSISTANT_TAB_ID)
        }
        continue
      }

      const normalizedTab = createWorkspaceViewTab(tab.view)
      if (normalizedTab.id === ASSISTANT_TAB_ID && hasAssistant) {
        if (typeof tab.id === "string") {
          restoredIds.set(tab.id, ASSISTANT_TAB_ID)
        }
        continue
      }
      if (!seen.has(normalizedTab.id)) {
        tabs.push(normalizedTab)
        seen.add(normalizedTab.id)
        if (normalizedTab.id === ASSISTANT_TAB_ID) {
          hasAssistant = true
        }
      }
      if (typeof tab.id === "string") {
        restoredIds.set(tab.id, normalizedTab.id)
      }
      continue
    }

    if (tab.type !== "file" || typeof tab.path !== "string") {
      continue
    }

    const normalizedTab = createWorkspaceFileTab(tab.path)
    if (!normalizedTab) {
      continue
    }
    if (seen.has(normalizedTab.id)) {
      if (typeof tab.id === "string") {
        restoredIds.set(tab.id, normalizedTab.id)
      }
      continue
    }
    if (!(await fileExists(normalizedTab.path))) {
      continue
    }

    tabs.push(normalizedTab)
    seen.add(normalizedTab.id)
    if (typeof tab.id === "string") {
      restoredIds.set(tab.id, normalizedTab.id)
    }
  }

  if (tabs.length === 0) {
    return { pane: null, hasAssistant, activeTabRestored: false }
  }

  const savedActiveId = typeof candidate.activeTabId === "string"
    ? candidate.activeTabId
    : tabs[0]?.id
  const restoredActiveId = savedActiveId
    ? restoredIds.get(savedActiveId) ?? savedActiveId
    : undefined
  const activeTabRestored = Boolean(restoredActiveId && seen.has(restoredActiveId))
  const activeTabId = activeTabRestored && restoredActiveId
    ? restoredActiveId
    : tabs[0]!.id

  return {
    pane: { id, tabs, activeTabId },
    hasAssistant,
    activeTabRestored,
  }
}

function normalizeSplitLayout(raw: unknown): WorkspaceSplitLayoutPercentages | null {
  if (!raw || typeof raw !== "object") {
    return null
  }

  const candidate = raw as Record<string, unknown>
  const primary = candidate.primary
  const secondary = candidate.secondary
  if (
    typeof primary !== "number"
    || !Number.isFinite(primary)
    || primary < 0
    || typeof secondary !== "number"
    || !Number.isFinite(secondary)
    || secondary < 0
  ) {
    return null
  }

  const total = primary + secondary
  if (total <= 0) {
    return null
  }

  return {
    primary: Number(((primary / total) * 100).toFixed(6)),
    secondary: Number(((secondary / total) * 100).toFixed(6)),
  }
}

async function normalizeWorkspaceSessionV1(
  candidate: Record<string, unknown>,
  fileExists: (path: string) => boolean | Promise<boolean>,
): Promise<WorkspaceSessionV2> {
  const result = await normalizeWorkspacePane({
    tabs: Array.isArray(candidate.tabs) ? candidate.tabs : [],
    activeTabId: typeof candidate.activeTabId === "string"
      ? candidate.activeTabId
      : ASSISTANT_TAB_ID,
  }, "primary", fileExists, false)
  const pane = result.pane ?? {
    id: "primary" as const,
    tabs: [],
    activeTabId: ASSISTANT_TAB_ID,
  }

  if (!result.hasAssistant) {
    const assistant = createWorkspaceViewTab("assistant")
    pane.tabs = [assistant, ...pane.tabs]
    if (!result.activeTabRestored) {
      pane.activeTabId = assistant.id
    }
  }

  return {
    version: 2,
    panes: [pane],
    focusedPaneId: "primary",
    splitLayout: null,
  }
}

export async function normalizeWorkspaceSession(
  raw: unknown,
  fileExists: (path: string) => boolean | Promise<boolean>,
): Promise<WorkspaceSession> {
  if (!raw || typeof raw !== "object") {
    return createDefaultWorkspaceSession()
  }

  const candidate = raw as Record<string, unknown>
  if (candidate.version !== 2 || !Array.isArray(candidate.panes)) {
    return normalizeWorkspaceSessionV1(candidate, fileExists)
  }

  const panes: WorkspacePaneState[] = []
  let hasAssistant = false
  for (const [index, rawPane] of candidate.panes.slice(0, 2).entries()) {
    const id: WorkspacePaneId = index === 0 ? "primary" : "secondary"
    const result = await normalizeWorkspacePane(rawPane, id, fileExists, hasAssistant)
    hasAssistant = result.hasAssistant
    if (result.pane) {
      panes.push(result.pane)
    }
  }

  if (panes.length === 0) {
    return createDefaultWorkspaceSession()
  }

  if (!hasAssistant) {
    const assistant = createWorkspaceViewTab("assistant")
    panes[0] = {
      ...panes[0]!,
      tabs: [assistant, ...panes[0]!.tabs],
    }
  }

  const normalizedPanes = panes.length === 1
    ? [{ ...panes[0]!, id: "primary" as const }]
    : [
        { ...panes[0]!, id: "primary" as const },
        { ...panes[1]!, id: "secondary" as const },
      ]
  const rawFocusedPaneId = candidate.focusedPaneId
  const focusedPaneId: WorkspacePaneId = normalizedPanes.length === 2 && rawFocusedPaneId === "secondary"
    ? "secondary"
    : "primary"

  return {
    version: 2,
    panes: normalizedPanes,
    focusedPaneId,
    splitLayout: normalizedPanes.length === 2
      ? normalizeSplitLayout(candidate.splitLayout) ?? { primary: 50, secondary: 50 }
      : null,
  }
}

function normalizeLayout(raw: unknown): PanelLayoutPercentages | null {
  if (!raw || typeof raw !== "object") {
    return null
  }

  const candidate = raw as Record<string, unknown>
  const values = [candidate.left, candidate.center, candidate.right]
  if (values.some((value) => typeof value !== "number" || !Number.isFinite(value) || value < 0)) {
    return null
  }

  const [left = 0, center = 0, right = 0] = values as number[]
  const total = left + center + right
  if (total <= 0) {
    return null
  }

  const scale = 100 / total
  return {
    left: Number((left * scale).toFixed(6)),
    center: Number((center * scale).toFixed(6)),
    right: Number((right * scale).toFixed(6)),
  }
}

export function normalizePanelLayoutState(raw: unknown): PanelLayoutState {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_PANEL_LAYOUT_STATE }
  }

  const candidate = raw as Record<string, unknown>
  return {
    version: 1,
    layout: normalizeLayout(candidate.layout),
    leftCollapsed: candidate.leftCollapsed === true,
    rightCollapsed: candidate.rightCollapsed === true,
  }
}
