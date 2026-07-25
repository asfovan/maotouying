import { getFileName, resolvePath } from "@/lib/path-utils"
import type {
  PanelLayoutPercentages,
  PanelLayoutState,
  WorkspaceFileTab,
  WorkspaceSessionV1,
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

export function createDefaultWorkspaceSession(): WorkspaceSessionV1 {
  return {
    version: 1,
    tabs: [createWorkspaceViewTab("assistant")],
    activeTabId: ASSISTANT_TAB_ID,
  }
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

export async function normalizeWorkspaceSession(
  raw: unknown,
  fileExists: (path: string) => boolean | Promise<boolean>,
): Promise<WorkspaceSessionV1> {
  if (!raw || typeof raw !== "object") {
    return createDefaultWorkspaceSession()
  }

  const candidate = raw as Record<string, unknown>
  const rawTabs = Array.isArray(candidate.tabs) ? candidate.tabs : []
  const tabs: WorkspaceTab[] = [createWorkspaceViewTab("assistant")]
  const seen = new Set<string>([ASSISTANT_TAB_ID])
  const restoredIds = new Map<string, string>([[ASSISTANT_TAB_ID, ASSISTANT_TAB_ID]])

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
      if (!seen.has(normalizedTab.id)) {
        tabs.push(normalizedTab)
        seen.add(normalizedTab.id)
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

  const savedActiveId = typeof candidate.activeTabId === "string"
    ? candidate.activeTabId
    : ASSISTANT_TAB_ID
  const activeTabId = restoredIds.get(savedActiveId) ?? savedActiveId

  return {
    version: 1,
    tabs,
    activeTabId: seen.has(activeTabId) ? activeTabId : ASSISTANT_TAB_ID,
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
