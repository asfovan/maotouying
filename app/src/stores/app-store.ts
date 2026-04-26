import { create } from "zustand"
import type { Case, FileNode } from "@/types/case"
import type { MessageReference } from "@/stores/chat-store"
import { getDefaultSkillGroup, type SkillGroupLabel } from "@/lib/skills-registry"

interface LlmConfig {
  provider: "custom" | "minimax" | "zhenguoai"
  apiKey: string
  model: string
  customEndpoint: string
  maxContextSize: number // max context window in characters
  zhenguoClaudeApiKey: string
  zhenguoOpenaiApiKey: string
  zhenguoChannel: "claude" | "openai"
  zhenguoModel: string
  zhenguoReasoningEffort: "low" | "medium" | "high"
  ocrEngine: "disabled" | "glm"
  ocrApiUrl: string
  ocrApiKey: string
  ocrModel: string
}

type ActiveView =
  | "overview"
  | "materials"
  | "search"
  | "assistant"
  | "commands"
  | "evidence"
  | "timeline"
  | "ocr-cache"
  | "knowledge"
  | "contract-review"
  | "settings"
type SettingsSection = "llm"

interface AppState {
  currentCase: Case | null
  fileTree: FileNode[]
  selectedFile: string | null
  fileContent: string
  leftPanelCollapsed: boolean
  pendingChatMentions: MessageReference[]
  rightPanelCollapsed: boolean
  activeView: ActiveView
  activeSkillGroup: SkillGroupLabel
  settingsSection: SettingsSection
  searchQuery: string
  contractReviewFile: string | null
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
  setRightPanelCollapsed: (collapsed: boolean) => void
  setActiveView: (view: ActiveView) => void
  setActiveSkillGroup: (group: SkillGroupLabel) => void
  setSettingsSection: (section: SettingsSection) => void
  setSearchQuery: (query: string) => void
  setContractReviewFile: (path: string | null) => void
  setLlmConfig: (config: LlmConfig) => void
  bumpDataVersion: () => void
  notifySkillsChanged: () => void
  reloadSkills: () => void
}

const DEFAULT_LLM_CONFIG: LlmConfig = {
  provider: "minimax",
  apiKey: "",
  maxContextSize: 204800,
  model: "MiniMax-M2.7",
  customEndpoint: "",
  zhenguoClaudeApiKey: "",
  zhenguoOpenaiApiKey: "",
  zhenguoChannel: "claude",
  zhenguoModel: "claude-opus-4-7",
  zhenguoReasoningEffort: "high",
  ocrEngine: "disabled",
  ocrApiUrl: "https://api.z.ai/api/paas/v4/layout_parsing",
  ocrApiKey: "",
  ocrModel: "glm-ocr",
}

export const useAppStore = create<AppState>((set) => ({
  currentCase: null,
  fileTree: [],
  selectedFile: null,
  fileContent: "",
  leftPanelCollapsed: false,
  pendingChatMentions: [],
  rightPanelCollapsed: false,
  activeView: "overview",
  activeSkillGroup: getDefaultSkillGroup(),
  settingsSection: "llm",
  searchQuery: "",
  contractReviewFile: null,
  llmConfig: DEFAULT_LLM_CONFIG,

  dataVersion: 0,
  skillsVersion: 0,
  skillReloadToken: 0,

  setCurrentCase: (currentCase) => set({ currentCase }),
  setFileTree: (fileTree) => set({ fileTree }),
  setSelectedFile: (selectedFile) => set({ selectedFile }),
  setFileContent: (fileContent) => set({ fileContent }),
  setLeftPanelCollapsed: (leftPanelCollapsed) => set({ leftPanelCollapsed }),
  addPendingChatMention: (mention) =>
    set((state) => ({
      pendingChatMentions: state.pendingChatMentions.some((item) => item.path === mention.path)
        ? state.pendingChatMentions
        : [...state.pendingChatMentions, mention],
    })),
  removePendingChatMention: (path) =>
    set((state) => ({
      pendingChatMentions: state.pendingChatMentions.filter((item) => item.path !== path),
    })),
  clearPendingChatMentions: () => set({ pendingChatMentions: [] }),
  setRightPanelCollapsed: (rightPanelCollapsed) => set({ rightPanelCollapsed }),
  setActiveView: (activeView) => set({ activeView }),
  setActiveSkillGroup: (activeSkillGroup) => set({ activeSkillGroup }),
  setSettingsSection: (settingsSection) => set({ settingsSection }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setContractReviewFile: (contractReviewFile) => set({ contractReviewFile }),
  setLlmConfig: (llmConfig) => set({ llmConfig }),
  bumpDataVersion: () => set((state) => ({ dataVersion: state.dataVersion + 1 })),
  notifySkillsChanged: () => set((state) => ({ skillsVersion: state.skillsVersion + 1 })),
  reloadSkills: () => set((state) => ({ skillReloadToken: state.skillReloadToken + 1 })),
}))

export { DEFAULT_LLM_CONFIG }
export type { AppState, ActiveView, LlmConfig, SettingsSection }
