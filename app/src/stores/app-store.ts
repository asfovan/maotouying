import { create } from "zustand"
import type { Case, FileNode } from "@/types/case"
import type { MessageReference } from "@/stores/chat-store"
import { getDefaultSkillGroup, type SkillGroupLabel } from "@/lib/skills-registry"
import { confirmDiscardDirtyDocuments } from "@/stores/editor-session-store"
import { normalizePath } from "@/lib/path-utils"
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

type ActiveView =
  | "overview"
  | "materials"
  | "search"
  | "assistant"
  | "commands"
  | "workflows"
  | "evidence"
  | "timeline"
  | "ocr-cache"
  | "knowledge"
  | "contract-review"
  | "document-desensitization"
  | "notifications"
  | "account"
  | "settings"
type SettingsSection = "llm" | "permissions" | "about"
type AccountTab = "profile" | "keys" | "wallet" | "membership" | "redeem" | "usage"

interface AppState {
  currentCase: Case | null
  fileTree: FileNode[]
  selectedFile: string | null
  fileContent: string
  leftPanelCollapsed: boolean
  pendingChatMentions: MessageReference[]
  chatMentionMultiSelect: boolean
  rightPanelCollapsed: boolean
  activeView: ActiveView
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

export const useAppStore = create<AppState>((set, get) => ({
  currentCase: null,
  fileTree: [],
  selectedFile: null,
  fileContent: "",
  leftPanelCollapsed: false,
  pendingChatMentions: [],
  chatMentionMultiSelect: false,
  rightPanelCollapsed: false,
  activeView: "overview",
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
        ? normalizePath(state.currentCase.path).replace(/\/+$/, "")
        : null
      const nextPath = currentCase?.path
        ? normalizePath(currentCase.path).replace(/\/+$/, "")
        : null
      return {
        currentCase,
        ...(previousPath !== nextPath ? { pendingChatMentions: [] } : {}),
      }
    }),
  setFileTree: (fileTree) => set({ fileTree }),
  setSelectedFile: (selectedFile) => set({ selectedFile }),
  setFileContent: (fileContent) => set({ fileContent }),
  setLeftPanelCollapsed: (leftPanelCollapsed) => set({ leftPanelCollapsed }),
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
  setRightPanelCollapsed: (rightPanelCollapsed) => set({ rightPanelCollapsed }),
  setActiveView: (activeView) => {
    if (get().activeView === activeView || confirmDiscardDirtyDocuments()) {
      set({ activeView })
    }
  },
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
