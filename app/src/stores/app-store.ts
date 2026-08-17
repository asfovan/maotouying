import { create } from "zustand"
import type { Case, FileNode } from "@/types/case"
import type { MessageReference } from "@/stores/chat-store"
import { confirmDiscardDirtyDocuments } from "@/stores/editor-session-store"
import { normalizePath, relativePath } from "@/lib/path-utils"
import {
  createDefaultWorkspaceSession,
  createWorkspaceFileTab,
  createWorkspaceViewTab,
  normalizeWorkspaceCasePath,
  ASSISTANT_TAB_ID,
  selectAdjacentWorkspaceTabId,
  workspaceEditorInstanceId,
} from "@/lib/workspace-session"
import {
  createEmptyProviderApiKeys,
  OCR_API_URL,
  OCR_MODEL,
  type ProviderApiKeys,
  type ProviderId,
  type ReasoningEffort,
} from "@/lib/zhenguo-models"
import {
  DEFAULT_BAIDU_OCR_SETTINGS,
  type BaiduOcrSettings,
} from "@/lib/ocr-providers"
import type {
  PanelLayoutState,
  WorkspacePaneId,
  WorkspacePaneState,
  WorkspaceSession,
  WorkspaceSplitLayoutPercentages,
  WorkspaceTab,
  WorkspaceView,
} from "@/types/workspace"

type EffortLevel = ReasoningEffort
type ThinkingLevel = "off" | "high"

const EFFORT_LEVELS: readonly EffortLevel[] = ["low", "high", "xhigh", "max"]
const THINKING_LEVELS: readonly ThinkingLevel[] = ["off", "high"]

interface LlmConfig {
  apiKeys: ProviderApiKeys
  maxInputContextTokens: number // advanced ceiling for estimated request input tokens
  selectedProvider: ProviderId
  selectedModel: string
  effortLevel: EffortLevel
  thinkingLevel: ThinkingLevel
  thinkingLevelsByModel?: Record<string, ThinkingLevel>
  ocrApiUrl: string
  ocrModel: string
  baiduOcr: BaiduOcrSettings
  // 全局"允许联网"开关。开启后,LLM 将获得 web_search / fetch_url 工具。
  webSearchEnabled: boolean
}

type ActiveView = WorkspaceView | "account" | "settings"
type SettingsSection = "account" | "llm" | "pkulaw" | "permissions" | "about"
type LlmSettingsSection = "chat-model" | "api-keys" | "ocr" | "advanced"
type AccountTab = "profile" | "keys" | "wallet" | "redeem" | "usage"

interface AppState {
  currentCase: Case | null
  fileTree: FileNode[]
  selectedFile: string | null
  fileContent: string
  pendingChatMentions: MessageReference[]
  chatMentionMultiSelect: boolean
  activeView: ActiveView
  workspacePanes: WorkspacePaneState[]
  focusedWorkspacePaneId: WorkspacePaneId
  activeWorkspaceTabId: string
  workspaceSplitLayout: WorkspaceSplitLayoutPercentages | null
  workspaceSessionCasePath: string | null
  panelLayoutState: PanelLayoutState
  settingsDialogOpen: boolean
  settingsSection: SettingsSection
  llmSettingsSection: LlmSettingsSection
  accountTab: AccountTab
  searchQuery: string
  contractReviewFile: string | null
  documentDesensitizationFile: string | null
  documentDesensitizationRunToken: number
  documentDesensitizationRunPending: boolean
  llmConfig: LlmConfig
  dataVersion: number

  setCurrentCase: (targetCase: Case | null) => void
  setFileTree: (tree: FileNode[]) => void
  setSelectedFile: (path: string | null) => void
  setFileContent: (content: string) => void
  setLeftPanelCollapsed: (collapsed: boolean) => void
  addPendingChatMention: (mention: MessageReference) => void
  removePendingChatMention: (path: string) => void
  clearPendingChatMentions: () => void
  setChatMentionMultiSelect: (enabled: boolean) => void
  setRightPanelCollapsed: (collapsed: boolean) => void
  setActiveView: (view: ActiveView) => void
  openWorkspaceView: (view: WorkspaceView) => boolean
  openFileTab: (path: string) => boolean
  focusWorkspacePane: (paneId: WorkspacePaneId) => boolean
  activateWorkspaceTab: (paneId: WorkspacePaneId, tabId: string) => boolean
  splitWorkspace: () => boolean
  moveWorkspaceTab: (
    sourcePaneId: WorkspacePaneId,
    targetPaneId: WorkspacePaneId,
    tabId: string,
    overTabId: string | null,
  ) => boolean
  closeWorkspaceTab: (paneId: WorkspacePaneId, tabId: string) => boolean
  closeAllWorkspaceTabs: (paneId: WorkspacePaneId) => boolean
  removeFileTabsUnderPath: (path: string) => void
  restoreWorkspaceSession: (casePath: string, session: WorkspaceSession) => void
  resetWorkspaceSession: (casePath?: string | null) => void
  setWorkspaceSplitLayout: (layout: WorkspaceSplitLayoutPercentages) => void
  setPanelLayoutState: (state: PanelLayoutState) => void
  setSettingsDialogOpen: (open: boolean) => void
  setSettingsSection: (section: SettingsSection) => void
  setLlmSettingsSection: (section: LlmSettingsSection) => void
  setAccountTab: (tab: AccountTab) => void
  setSearchQuery: (query: string) => void
  setContractReviewFile: (path: string | null) => void
  setDocumentDesensitizationFile: (path: string | null) => void
  requestDocumentDesensitizationRun: (path: string) => void
  consumeDocumentDesensitizationRun: (token: number) => void
  setLlmConfig: (config: LlmConfig) => void
  bumpDataVersion: () => void
}

// 用户侧的输入上下文预算上限。实际预算取 min(本值, 当前模型上限) × 安全系数，
// 所以这里放宽到 1M 后，OpenAI 仍会被模型自身的 400K 卡住，只有 1M 上下文的
// Anthropic 模型才真正吃得满。
export const DEFAULT_MAX_INPUT_CONTEXT_TOKENS = 1_000_000

const DEFAULT_LLM_CONFIG: LlmConfig = {
  apiKeys: createEmptyProviderApiKeys(),
  maxInputContextTokens: DEFAULT_MAX_INPUT_CONTEXT_TOKENS,
  selectedProvider: "openai",
  selectedModel: "gpt-5.6-terra",
  effortLevel: "xhigh",
  thinkingLevel: "off",
  thinkingLevelsByModel: {},
  ocrApiUrl: OCR_API_URL,
  ocrModel: OCR_MODEL,
  baiduOcr: { ...DEFAULT_BAIDU_OCR_SETTINGS },
  webSearchEnabled: false,
}

const DEFAULT_WORKSPACE_SESSION = createDefaultWorkspaceSession()

function getWorkspacePane(
  state: Pick<AppState, "workspacePanes">,
  paneId: WorkspacePaneId,
): WorkspacePaneState | undefined {
  return state.workspacePanes.find((pane) => pane.id === paneId)
}

function getFocusedWorkspacePane(
  state: Pick<AppState, "workspacePanes" | "focusedWorkspacePaneId">,
): WorkspacePaneState | undefined {
  return getWorkspacePane(state, state.focusedWorkspacePaneId) ?? state.workspacePanes[0]
}

function getPaneActiveTab(pane: WorkspacePaneState | undefined): WorkspaceTab | undefined {
  return pane?.tabs.find((tab) => tab.id === pane.activeTabId) ?? pane?.tabs[0]
}

function confirmLeavingPaneActiveFile(
  state: AppState,
  paneId: WorkspacePaneId,
  nextTabId: string,
): boolean {
  const pane = getWorkspacePane(state, paneId)
  if (!pane || pane.activeTabId === nextTabId) {
    return true
  }

  const activeTab = getPaneActiveTab(pane)
  if (activeTab?.type !== "file") {
    return true
  }

  return confirmDiscardDirtyDocuments({
    casePath: state.currentCase?.path,
    filePath: activeTab.path,
    ownerId: workspaceEditorInstanceId(paneId, activeTab.id),
  })
}

function activeTabState(tab: WorkspaceTab): Partial<AppState> {
  if (tab.type === "file") {
    return {
      activeWorkspaceTabId: tab.id,
      selectedFile: tab.path,
    }
  }

  return {
    activeWorkspaceTabId: tab.id,
    activeView: tab.view,
  }
}

function workspaceStatePatch(
  panes: WorkspacePaneState[],
  focusedPaneId: WorkspacePaneId,
): Partial<AppState> {
  const normalizedPanes = panes.length === 1
    ? [{ ...panes[0]!, id: "primary" as const }]
    : panes
  const normalizedFocusedPaneId: WorkspacePaneId = normalizedPanes.some(
    (pane) => pane.id === focusedPaneId,
  )
    ? focusedPaneId
    : "primary"
  const focusedPane = normalizedPanes.find((pane) => pane.id === normalizedFocusedPaneId)
    ?? normalizedPanes[0]
  const activeTab = getPaneActiveTab(focusedPane)
    ?? createWorkspaceViewTab("assistant")

  return {
    workspacePanes: normalizedPanes,
    focusedWorkspacePaneId: normalizedFocusedPaneId,
    ...activeTabState(activeTab),
  }
}

function insertTabBefore(
  tabs: WorkspaceTab[],
  tab: WorkspaceTab,
  overTabId: string | null,
): WorkspaceTab[] {
  if (!overTabId) {
    return [...tabs, tab]
  }
  const index = tabs.findIndex((item) => item.id === overTabId)
  if (index < 0) {
    return [...tabs, tab]
  }
  return [...tabs.slice(0, index), tab, ...tabs.slice(index)]
}

export const useAppStore = create<AppState>((set, get) => ({
  currentCase: null,
  fileTree: [],
  selectedFile: null,
  fileContent: "",
  pendingChatMentions: [],
  chatMentionMultiSelect: false,
  activeView: "assistant",
  workspacePanes: DEFAULT_WORKSPACE_SESSION.panes,
  focusedWorkspacePaneId: DEFAULT_WORKSPACE_SESSION.focusedPaneId,
  activeWorkspaceTabId: DEFAULT_WORKSPACE_SESSION.panes[0]!.activeTabId,
  workspaceSplitLayout: DEFAULT_WORKSPACE_SESSION.splitLayout,
  workspaceSessionCasePath: null,
  panelLayoutState: {
    version: 1,
    layout: null,
    leftCollapsed: false,
    rightCollapsed: false,
  },
  settingsDialogOpen: false,
  settingsSection: "llm",
  llmSettingsSection: "chat-model",
  accountTab: "profile",
  searchQuery: "",
  contractReviewFile: null,
  documentDesensitizationFile: null,
  documentDesensitizationRunToken: 0,
  documentDesensitizationRunPending: false,
  llmConfig: DEFAULT_LLM_CONFIG,

  dataVersion: 0,

  setCurrentCase: (currentCase) =>
    set((state) => {
      const previousPath = state.currentCase?.path
        ? normalizeWorkspaceCasePath(state.currentCase.path)
        : null
      const nextPath = currentCase?.path
        ? normalizeWorkspaceCasePath(currentCase.path)
        : null
      return {
        currentCase,
        ...(previousPath !== nextPath
          ? {
              pendingChatMentions: [],
              workspaceSessionCasePath: null,
            }
          : {}),
      }
    }),
  setFileTree: (fileTree) => set({ fileTree }),
  setSelectedFile: (selectedFile) => set({ selectedFile }),
  setFileContent: (fileContent) => set({ fileContent }),
  setLeftPanelCollapsed: (leftCollapsed) =>
    set((state) => ({
      panelLayoutState: { ...state.panelLayoutState, leftCollapsed },
    })),
  addPendingChatMention: (mention) =>
    set((state) => ({
      pendingChatMentions: state.chatMentionMultiSelect
        ? state.pendingChatMentions.some((item) => item.path === mention.path)
          ? state.pendingChatMentions
          : [...state.pendingChatMentions, mention]
        : [mention],
    })),
  removePendingChatMention: (path) =>
    set((state) => ({
      pendingChatMentions: state.pendingChatMentions.filter((item) => item.path !== path),
    })),
  clearPendingChatMentions: () => set({ pendingChatMentions: [] }),
  setChatMentionMultiSelect: (chatMentionMultiSelect) =>
    set((state) => ({
      chatMentionMultiSelect,
      pendingChatMentions: chatMentionMultiSelect
        ? state.pendingChatMentions
        : state.pendingChatMentions.slice(-1),
    })),
  setRightPanelCollapsed: (rightCollapsed) =>
    set((state) => ({
      panelLayoutState: { ...state.panelLayoutState, rightCollapsed },
    })),
  setActiveView: (activeView) => {
    if (activeView === "account") {
      set({ settingsDialogOpen: true, settingsSection: "account" })
      return
    }
    if (activeView === "settings") {
      set({ settingsDialogOpen: true })
      return
    }
    get().openWorkspaceView(activeView)
  },
  openWorkspaceView: (view) => {
    const nextTab = createWorkspaceViewTab(view)
    const state = get()
    if (view === "assistant") {
      const assistantPane = state.workspacePanes.find((pane) =>
        pane.tabs.some((tab) => tab.id === ASSISTANT_TAB_ID),
      )
      if (assistantPane) {
        return get().activateWorkspaceTab(assistantPane.id, ASSISTANT_TAB_ID)
      }
    }

    const focusedPane = getFocusedWorkspacePane(state)
    if (!focusedPane) {
      return false
    }
    if (focusedPane.tabs.some((tab) => tab.id === nextTab.id)) {
      return get().activateWorkspaceTab(focusedPane.id, nextTab.id)
    }
    if (!confirmLeavingPaneActiveFile(state, focusedPane.id, nextTab.id)) {
      return false
    }

    const panes = state.workspacePanes.map((pane) => pane.id === focusedPane.id
      ? { ...pane, tabs: [...pane.tabs, nextTab], activeTabId: nextTab.id }
      : pane)
    set(workspaceStatePatch(panes, focusedPane.id))
    return true
  },
  openFileTab: (path) => {
    const nextTab = createWorkspaceFileTab(path)
    if (!nextTab) {
      return false
    }

    const state = get()
    if (!state.currentCase || relativePath(state.currentCase.path, nextTab.path) === null) {
      return false
    }
    const focusedPane = getFocusedWorkspacePane(state)
    if (!focusedPane) {
      return false
    }
    if (focusedPane.tabs.some((tab) => tab.id === nextTab.id)) {
      return get().activateWorkspaceTab(focusedPane.id, nextTab.id)
    }
    if (!confirmLeavingPaneActiveFile(state, focusedPane.id, nextTab.id)) {
      return false
    }

    const panes = state.workspacePanes.map((pane) => pane.id === focusedPane.id
      ? { ...pane, tabs: [...pane.tabs, nextTab], activeTabId: nextTab.id }
      : pane)
    set(workspaceStatePatch(panes, focusedPane.id))
    return true
  },
  focusWorkspacePane: (paneId) => {
    const state = get()
    const pane = getWorkspacePane(state, paneId)
    const activeTab = getPaneActiveTab(pane)
    if (!pane || !activeTab) {
      return false
    }

    set({ focusedWorkspacePaneId: pane.id, ...activeTabState(activeTab) })
    return true
  },
  activateWorkspaceTab: (paneId, tabId) => {
    const state = get()
    const pane = getWorkspacePane(state, paneId)
    const nextTab = pane?.tabs.find((tab) => tab.id === tabId)
    if (!pane || !nextTab || !confirmLeavingPaneActiveFile(state, paneId, tabId)) {
      return false
    }

    const panes = state.workspacePanes.map((item) => item.id === paneId
      ? { ...item, activeTabId: tabId }
      : item)
    set(workspaceStatePatch(panes, paneId))
    return true
  },
  splitWorkspace: () => {
    const state = get()
    if (state.workspacePanes.length !== 1) {
      return false
    }
    const primaryPane = state.workspacePanes[0]
    const activeTab = getPaneActiveTab(primaryPane)
    if (
      !primaryPane
      || !activeTab
      || activeTab.id === ASSISTANT_TAB_ID
      || primaryPane.tabs.length < 2
    ) {
      return false
    }

    if (
      activeTab.type === "file"
      && !confirmDiscardDirtyDocuments({
        casePath: state.currentCase?.path,
        filePath: activeTab.path,
        ownerId: workspaceEditorInstanceId("primary", activeTab.id),
      })
    ) {
      return false
    }

    const primaryTabs = primaryPane.tabs.filter((tab) => tab.id !== activeTab.id)
    const adjacentTabId = selectAdjacentWorkspaceTabId(primaryPane.tabs, activeTab.id)
    const primaryActiveTabId = primaryTabs.some((tab) => tab.id === adjacentTabId)
      ? adjacentTabId
      : primaryTabs[0]!.id

    const panes: WorkspacePaneState[] = [
      {
        ...primaryPane,
        id: "primary",
        tabs: primaryTabs,
        activeTabId: primaryActiveTabId,
      },
      { id: "secondary", tabs: [activeTab], activeTabId: activeTab.id },
    ]
    set({
      ...workspaceStatePatch(panes, "secondary"),
      workspaceSplitLayout: { primary: 50, secondary: 50 },
    })
    return true
  },
  moveWorkspaceTab: (sourcePaneId, targetPaneId, tabId, overTabId) => {
    const state = get()
    const sourcePane = getWorkspacePane(state, sourcePaneId)
    const targetPane = getWorkspacePane(state, targetPaneId)
    const movingTab = sourcePane?.tabs.find((tab) => tab.id === tabId)
    if (!sourcePane || !targetPane || !movingTab) {
      return false
    }

    if (sourcePaneId === targetPaneId) {
      if (!overTabId || overTabId === tabId) {
        return false
      }
      const oldIndex = sourcePane.tabs.findIndex((tab) => tab.id === tabId)
      const newIndex = sourcePane.tabs.findIndex((tab) => tab.id === overTabId)
      if (oldIndex < 0 || newIndex < 0) {
        return false
      }
      const tabs = [...sourcePane.tabs]
      const [removed] = tabs.splice(oldIndex, 1)
      tabs.splice(newIndex, 0, removed!)
      set({
        workspacePanes: state.workspacePanes.map((pane) => pane.id === sourcePaneId
          ? { ...pane, tabs }
          : pane),
      })
      return true
    }

    if (
      sourcePane.activeTabId === tabId
      && movingTab.type === "file"
      && !confirmDiscardDirtyDocuments({
        casePath: state.currentCase?.path,
        filePath: movingTab.path,
        ownerId: workspaceEditorInstanceId(sourcePaneId, movingTab.id),
      })
    ) {
      return false
    }

    const sourceTabs = sourcePane.tabs.filter((tab) => tab.id !== tabId)
    const targetHasTab = targetPane.tabs.some((tab) => tab.id === tabId)
    const targetTabs = targetHasTab
      ? targetPane.tabs
      : insertTabBefore(targetPane.tabs, movingTab, overTabId)
    const sourceActiveTabId = sourcePane.activeTabId === tabId
      ? selectAdjacentWorkspaceTabId(sourcePane.tabs, tabId)
      : sourcePane.activeTabId
    const nextSourcePane: WorkspacePaneState = {
      ...sourcePane,
      tabs: sourceTabs,
      activeTabId: sourceTabs.some((tab) => tab.id === sourceActiveTabId)
        ? sourceActiveTabId
        : sourceTabs[0]?.id ?? ASSISTANT_TAB_ID,
    }
    const nextTargetPane: WorkspacePaneState = {
      ...targetPane,
      tabs: targetTabs,
      activeTabId: tabId,
    }

    if (sourceTabs.length === 0) {
      set({
        ...workspaceStatePatch([{ ...nextTargetPane, id: "primary" }], "primary"),
        workspaceSplitLayout: null,
      })
      return true
    }

    const panes = state.workspacePanes.map((pane) => {
      if (pane.id === sourcePaneId) return nextSourcePane
      if (pane.id === targetPaneId) return nextTargetPane
      return pane
    })
    set(workspaceStatePatch(panes, targetPaneId))
    return true
  },
  closeWorkspaceTab: (paneId, tabId) => {
    const state = get()
    const pane = getWorkspacePane(state, paneId)
    const closingTab = pane?.tabs.find((tab) => tab.id === tabId)
    if (!pane || !closingTab) {
      return false
    }
    const isSplit = state.workspacePanes.length === 2
    if (!closingTab.closable && !(isSplit && closingTab.id === ASSISTANT_TAB_ID)) {
      return false
    }
    if (
      closingTab.type === "file"
      && !confirmDiscardDirtyDocuments({
        casePath: state.currentCase?.path,
        filePath: closingTab.path,
        ownerId: workspaceEditorInstanceId(paneId, closingTab.id),
      })
    ) {
      return false
    }

    const otherPane = state.workspacePanes.find((item) => item.id !== paneId)
    let nextOtherPane = otherPane
    if (closingTab.id === ASSISTANT_TAB_ID && otherPane) {
      const assistant = createWorkspaceViewTab("assistant")
      nextOtherPane = otherPane.tabs.some((tab) => tab.id === ASSISTANT_TAB_ID)
        ? otherPane
        : { ...otherPane, tabs: [...otherPane.tabs, assistant] }
    }

    const tabs = pane.tabs.filter((tab) => tab.id !== tabId)
    if (tabs.length === 0 && nextOtherPane) {
      set({
        ...workspaceStatePatch([{ ...nextOtherPane, id: "primary" }], "primary"),
        workspaceSplitLayout: null,
      })
      return true
    }

    const adjacentTabId = pane.activeTabId === tabId
      ? selectAdjacentWorkspaceTabId(pane.tabs, tabId)
      : pane.activeTabId
    const nextPane: WorkspacePaneState = {
      ...pane,
      tabs,
      activeTabId: tabs.some((tab) => tab.id === adjacentTabId)
        ? adjacentTabId
        : tabs[0]!.id,
    }
    const panes = state.workspacePanes.map((item) => {
      if (item.id === paneId) return nextPane
      if (nextOtherPane && item.id === nextOtherPane.id) return nextOtherPane
      return item
    })
    set(workspaceStatePatch(panes, state.focusedWorkspacePaneId))
    return true
  },
  closeAllWorkspaceTabs: (paneId) => {
    const state = get()
    const pane = getWorkspacePane(state, paneId)
    if (!pane) {
      return false
    }

    const isSplit = state.workspacePanes.length === 2
    const closingTabs = isSplit ? pane.tabs : pane.tabs.filter((tab) => tab.closable)
    if (closingTabs.length === 0) {
      return false
    }
    const closingFilePaths = closingTabs
      .filter((tab) => tab.type === "file")
      .map((tab) => tab.path)
    if (
      closingFilePaths.length > 0
      && !confirmDiscardDirtyDocuments({
        casePath: state.currentCase?.path,
        filePaths: closingFilePaths,
        ownerIds: closingTabs.map((tab) => workspaceEditorInstanceId(paneId, tab.id)),
      })
    ) {
      return false
    }

    if (isSplit) {
      const otherPane = state.workspacePanes.find((item) => item.id !== paneId)!
      const assistant = pane.tabs.find((tab) => tab.id === ASSISTANT_TAB_ID)
      const tabs = assistant && !otherPane.tabs.some((tab) => tab.id === ASSISTANT_TAB_ID)
        ? [...otherPane.tabs, assistant]
        : otherPane.tabs
      const activeTabId = tabs.some((tab) => tab.id === otherPane.activeTabId)
        ? otherPane.activeTabId
        : tabs[0]?.id ?? ASSISTANT_TAB_ID
      set({
        ...workspaceStatePatch([{ id: "primary", tabs, activeTabId }], "primary"),
        workspaceSplitLayout: null,
      })
      return true
    }

    const assistantTab = pane.tabs.find((tab) => tab.id === ASSISTANT_TAB_ID)
      ?? createWorkspaceViewTab("assistant")
    set(workspaceStatePatch([{
      id: "primary",
      tabs: [assistantTab],
      activeTabId: assistantTab.id,
    }], "primary"))
    return true
  },
  removeFileTabsUnderPath: (path) => {
    const normalizedTarget = normalizePath(path).replace(/\/+$/, "")
    const state = get()
    const isAffected = (tab: WorkspaceTab) =>
      tab.type === "file"
      && (
        normalizePath(tab.path) === normalizedTarget
        || normalizePath(tab.path).startsWith(`${normalizedTarget}/`)
      )
    const panes = state.workspacePanes
      .map((pane) => {
        const tabs = pane.tabs.filter((tab) => !isAffected(tab))
        if (tabs.length === 0) return null
        const activeTab = getPaneActiveTab(pane)
        if (!activeTab || !isAffected(activeTab)) return { ...pane, tabs }
        const nextTabId = selectAdjacentWorkspaceTabId(pane.tabs, activeTab.id)
        return {
          ...pane,
          tabs,
          activeTabId: tabs.some((tab) => tab.id === nextTabId)
            ? nextTabId
            : tabs[0]!.id,
        }
      })
      .filter((pane): pane is WorkspacePaneState => Boolean(pane))

    if (panes.length === 0) {
      const session = createDefaultWorkspaceSession()
      set({
        ...workspaceStatePatch(session.panes, session.focusedPaneId),
        workspaceSplitLayout: null,
      })
      return
    }

    set({
      ...workspaceStatePatch(panes, state.focusedWorkspacePaneId),
      ...(panes.length === 1 ? { workspaceSplitLayout: null } : {}),
    })
  },
  restoreWorkspaceSession: (casePath, session) => {
    set({
      ...workspaceStatePatch(session.panes, session.focusedPaneId),
      workspaceSplitLayout: session.splitLayout,
      workspaceSessionCasePath: normalizeWorkspaceCasePath(casePath),
    })
  },
  resetWorkspaceSession: (casePath = null) => {
    const session = createDefaultWorkspaceSession()
    set({
      ...workspaceStatePatch(session.panes, session.focusedPaneId),
      workspaceSplitLayout: session.splitLayout,
      workspaceSessionCasePath: casePath
        ? normalizeWorkspaceCasePath(casePath)
        : null,
    })
  },
  setWorkspaceSplitLayout: (workspaceSplitLayout) => set({ workspaceSplitLayout }),
  setPanelLayoutState: (panelLayoutState) => set({ panelLayoutState }),
  setSettingsDialogOpen: (settingsDialogOpen) => set({ settingsDialogOpen }),
  setSettingsSection: (settingsSection) => set({ settingsSection }),
  setLlmSettingsSection: (llmSettingsSection) => set({ llmSettingsSection }),
  setAccountTab: (accountTab) => set({ accountTab }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setContractReviewFile: (contractReviewFile) => set({ contractReviewFile }),
  setDocumentDesensitizationFile: (documentDesensitizationFile) =>
    set({
      documentDesensitizationFile,
      ...(documentDesensitizationFile === null
        ? { documentDesensitizationRunPending: false }
        : {}),
    }),
  requestDocumentDesensitizationRun: (documentDesensitizationFile) =>
    set((state) => ({
      documentDesensitizationFile,
      documentDesensitizationRunToken: state.documentDesensitizationRunToken + 1,
      documentDesensitizationRunPending: true,
    })),
  consumeDocumentDesensitizationRun: (token) =>
    set((state) => (
      state.documentDesensitizationRunToken === token
        ? { documentDesensitizationRunPending: false }
        : {}
    )),
  setLlmConfig: (llmConfig) => set({ llmConfig }),
  bumpDataVersion: () => set((state) => ({ dataVersion: state.dataVersion + 1 })),
}))

export { DEFAULT_LLM_CONFIG, EFFORT_LEVELS, THINKING_LEVELS }
export type {
  AccountTab,
  AppState,
  ActiveView,
  EffortLevel,
  LlmConfig,
  LlmSettingsSection,
  SettingsSection,
  ThinkingLevel,
}

if (import.meta.env.DEV && typeof window !== "undefined") {
  void import("@/stores/auth-store")
}
