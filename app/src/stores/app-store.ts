import { create } from "zustand"
import type { Case, FileNode } from "@/types/case"
import type { MessageReference } from "@/stores/chat-store"
import { getDefaultSkillGroup, type SkillGroupLabel } from "@/lib/skills-registry"
import { confirmDiscardDirtyDocuments } from "@/stores/editor-session-store"
import { normalizePath, relativePath } from "@/lib/path-utils"
import {
  createDefaultWorkspaceSession,
  createWorkspaceFileTab,
  createWorkspaceViewTab,
  normalizeWorkspaceCasePath,
  OVERVIEW_TAB_ID,
  selectAdjacentWorkspaceTabId,
} from "@/lib/workspace-session"
import {
  createEmptyProviderApiKeys,
  OCR_API_URL,
  OCR_MODEL,
  type ProviderApiKeys,
  type ProviderId,
} from "@/lib/zhenguo-models"
import {
  DEFAULT_BAIDU_OCR_SETTINGS,
  type BaiduOcrSettings,
} from "@/lib/ocr-providers"
import type {
  PanelLayoutState,
  WorkspaceSessionV1,
  WorkspaceTab,
  WorkspaceView,
} from "@/types/workspace"

type ThinkingLevel = "off" | "high" | "xhigh"

const THINKING_LEVELS: readonly ThinkingLevel[] = ["off", "high", "xhigh"]

interface LlmConfig {
  apiKeys: ProviderApiKeys
  maxContextSize: number // max context window in characters
  selectedProvider: ProviderId
  selectedModel: string
  thinkingLevel: ThinkingLevel
  ocrApiUrl: string
  ocrModel: string
  baiduOcr: BaiduOcrSettings
  // 全局"允许联网"开关。开启后,LLM 将获得 web_search / fetch_url 工具。
  webSearchEnabled: boolean
}

type ActiveView = WorkspaceView | "account" | "settings"
type SettingsSection = "llm" | "permissions" | "about"
type AccountTab = "profile" | "keys" | "wallet" | "membership" | "redeem" | "usage"

interface AppState {
  currentCase: Case | null
  fileTree: FileNode[]
  selectedFile: string | null
  fileContent: string
  pendingChatMentions: MessageReference[]
  chatMentionMultiSelect: boolean
  activeView: ActiveView
  workspaceTabs: WorkspaceTab[]
  activeWorkspaceTabId: string
  workspaceSessionCasePath: string | null
  panelLayoutState: PanelLayoutState
  accountDialogOpen: boolean
  settingsDialogOpen: boolean
  activeSkillGroup: SkillGroupLabel
  settingsSection: SettingsSection
  accountTab: AccountTab
  searchQuery: string
  contractReviewFile: string | null
  documentDesensitizationFile: string | null
  documentDesensitizationRunToken: number
  documentDesensitizationRunPending: boolean
  llmConfig: LlmConfig
  dataVersion: number
  skillsVersion: number
  skillReloadToken: number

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
  activateWorkspaceTab: (tabId: string) => boolean
  closeWorkspaceTab: (tabId: string) => boolean
  closeAllWorkspaceTabs: () => boolean
  removeFileTabsUnderPath: (path: string) => void
  restoreWorkspaceSession: (casePath: string, session: WorkspaceSessionV1) => void
  resetWorkspaceSession: (casePath?: string | null) => void
  setPanelLayoutState: (state: PanelLayoutState) => void
  setAccountDialogOpen: (open: boolean) => void
  setSettingsDialogOpen: (open: boolean) => void
  setActiveSkillGroup: (group: SkillGroupLabel) => void
  setSettingsSection: (section: SettingsSection) => void
  setAccountTab: (tab: AccountTab) => void
  setSearchQuery: (query: string) => void
  setContractReviewFile: (path: string | null) => void
  setDocumentDesensitizationFile: (path: string | null) => void
  requestDocumentDesensitizationRun: (path: string) => void
  consumeDocumentDesensitizationRun: (token: number) => void
  setLlmConfig: (config: LlmConfig) => void
  bumpDataVersion: () => void
  notifySkillsChanged: () => void
  reloadSkills: () => void
}

const DEFAULT_LLM_CONFIG: LlmConfig = {
  apiKeys: createEmptyProviderApiKeys(),
  maxContextSize: 204800,
  selectedProvider: "openai",
  selectedModel: "gpt-5.6-luna",
  thinkingLevel: "off",
  ocrApiUrl: OCR_API_URL,
  ocrModel: OCR_MODEL,
  baiduOcr: { ...DEFAULT_BAIDU_OCR_SETTINGS },
  webSearchEnabled: false,
}

const DEFAULT_WORKSPACE_SESSION = createDefaultWorkspaceSession()

function getActiveWorkspaceTab(state: AppState): WorkspaceTab | undefined {
  return state.workspaceTabs.find((tab) => tab.id === state.activeWorkspaceTabId)
}

function confirmLeavingActiveFile(state: AppState, nextTabId: string): boolean {
  if (state.activeWorkspaceTabId === nextTabId) {
    return true
  }

  const activeTab = getActiveWorkspaceTab(state)
  if (activeTab?.type !== "file") {
    return true
  }

  return confirmDiscardDirtyDocuments({
    casePath: state.currentCase?.path,
    filePath: activeTab.path,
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

export const useAppStore = create<AppState>((set, get) => ({
  currentCase: null,
  fileTree: [],
  selectedFile: null,
  fileContent: "",
  pendingChatMentions: [],
  chatMentionMultiSelect: false,
  activeView: "overview",
  workspaceTabs: DEFAULT_WORKSPACE_SESSION.tabs,
  activeWorkspaceTabId: DEFAULT_WORKSPACE_SESSION.activeTabId,
  workspaceSessionCasePath: null,
  panelLayoutState: {
    version: 1,
    layout: null,
    leftCollapsed: false,
    rightCollapsed: false,
  },
  accountDialogOpen: false,
  settingsDialogOpen: false,
  activeSkillGroup: getDefaultSkillGroup(),
  settingsSection: "llm",
  accountTab: "profile",
  searchQuery: "",
  contractReviewFile: null,
  documentDesensitizationFile: null,
  documentDesensitizationRunToken: 0,
  documentDesensitizationRunPending: false,
  llmConfig: DEFAULT_LLM_CONFIG,

  dataVersion: 0,
  skillsVersion: 0,
  skillReloadToken: 0,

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
      set({ accountDialogOpen: true })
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
    if (!confirmLeavingActiveFile(state, nextTab.id)) {
      return false
    }

    set({
      workspaceTabs: state.workspaceTabs.some((tab) => tab.id === nextTab.id)
        ? state.workspaceTabs
        : [...state.workspaceTabs, nextTab],
      ...activeTabState(nextTab),
    })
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
    if (!confirmLeavingActiveFile(state, nextTab.id)) {
      return false
    }

    set({
      workspaceTabs: state.workspaceTabs.some((tab) => tab.id === nextTab.id)
        ? state.workspaceTabs
        : [...state.workspaceTabs, nextTab],
      ...activeTabState(nextTab),
    })
    return true
  },
  activateWorkspaceTab: (tabId) => {
    const state = get()
    const nextTab = state.workspaceTabs.find((tab) => tab.id === tabId)
    if (!nextTab || !confirmLeavingActiveFile(state, tabId)) {
      return false
    }

    set(activeTabState(nextTab))
    return true
  },
  closeWorkspaceTab: (tabId) => {
    const state = get()
    const closingTab = state.workspaceTabs.find((tab) => tab.id === tabId)
    if (!closingTab?.closable) {
      return false
    }
    if (
      closingTab.type === "file"
      && !confirmDiscardDirtyDocuments({
        casePath: state.currentCase?.path,
        filePath: closingTab.path,
      })
    ) {
      return false
    }

    const nextTabs = state.workspaceTabs.filter((tab) => tab.id !== tabId)
    if (state.activeWorkspaceTabId !== tabId) {
      set({ workspaceTabs: nextTabs })
      return true
    }

    const nextTabId = selectAdjacentWorkspaceTabId(state.workspaceTabs, tabId)
    const nextTab = nextTabs.find((tab) => tab.id === nextTabId) ?? nextTabs[0]
    if (!nextTab) {
      const fallback = createWorkspaceViewTab("overview")
      set({ workspaceTabs: [fallback], ...activeTabState(fallback) })
      return true
    }

    set({ workspaceTabs: nextTabs, ...activeTabState(nextTab) })
    return true
  },
  closeAllWorkspaceTabs: () => {
    const state = get()
    const closableTabs = state.workspaceTabs.filter((tab) => tab.closable)
    if (closableTabs.length === 0) {
      return false
    }

    const closingFilePaths = closableTabs
      .filter((tab) => tab.type === "file")
      .map((tab) => tab.path)
    if (
      closingFilePaths.length > 0
      && !confirmDiscardDirtyDocuments({
        casePath: state.currentCase?.path,
        filePaths: closingFilePaths,
      })
    ) {
      return false
    }

    const remainingTabs = state.workspaceTabs.filter((tab) => !tab.closable)
    const overviewTab = remainingTabs.find((tab) => tab.id === OVERVIEW_TAB_ID)
      ?? createWorkspaceViewTab("overview")
    set({
      workspaceTabs: remainingTabs.some((tab) => tab.id === OVERVIEW_TAB_ID)
        ? remainingTabs
        : [overviewTab, ...remainingTabs],
      ...activeTabState(overviewTab),
    })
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
    const nextTabs = state.workspaceTabs.filter((tab) => !isAffected(tab))
    const activeTab = getActiveWorkspaceTab(state)
    if (!activeTab || !isAffected(activeTab)) {
      set({ workspaceTabs: nextTabs })
      return
    }

    const nextTabId = selectAdjacentWorkspaceTabId(state.workspaceTabs, activeTab.id)
    const nextTab = nextTabs.find((tab) => tab.id === nextTabId)
      ?? nextTabs[0]
      ?? createWorkspaceViewTab("overview")
    set({
      workspaceTabs: nextTabs.length > 0 ? nextTabs : [nextTab],
      ...activeTabState(nextTab),
    })
  },
  restoreWorkspaceSession: (casePath, session) => {
    const activeTab = session.tabs.find((tab) => tab.id === session.activeTabId)
      ?? session.tabs[0]
      ?? createWorkspaceViewTab("overview")
    set({
      workspaceTabs: session.tabs.length > 0 ? session.tabs : [activeTab],
      workspaceSessionCasePath: normalizeWorkspaceCasePath(casePath),
      ...activeTabState(activeTab),
    })
  },
  resetWorkspaceSession: (casePath = null) => {
    const session = createDefaultWorkspaceSession()
    set({
      workspaceTabs: session.tabs,
      activeWorkspaceTabId: session.activeTabId,
      workspaceSessionCasePath: casePath
        ? normalizeWorkspaceCasePath(casePath)
        : null,
      activeView: "overview",
    })
  },
  setPanelLayoutState: (panelLayoutState) => set({ panelLayoutState }),
  setAccountDialogOpen: (accountDialogOpen) => set({ accountDialogOpen }),
  setSettingsDialogOpen: (settingsDialogOpen) => set({ settingsDialogOpen }),
  setActiveSkillGroup: (activeSkillGroup) => set({ activeSkillGroup }),
  setSettingsSection: (settingsSection) => set({ settingsSection }),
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
  notifySkillsChanged: () => set((state) => ({ skillsVersion: state.skillsVersion + 1 })),
  reloadSkills: () => set((state) => ({ skillReloadToken: state.skillReloadToken + 1 })),
}))

export { DEFAULT_LLM_CONFIG, THINKING_LEVELS }
export type { AccountTab, AppState, ActiveView, LlmConfig, SettingsSection, ThinkingLevel }

if (import.meta.env.DEV && typeof window !== "undefined") {
  void import("@/stores/auth-store")
}
