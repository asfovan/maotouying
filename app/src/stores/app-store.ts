import { create } from "zustand"
import type { Case, FileNode } from "@/types/case"

interface LlmConfig {
  provider: "openai" | "anthropic" | "google" | "ollama" | "custom" | "minimax"
  apiKey: string
  model: string
  ollamaUrl: string
  customEndpoint: string
  maxContextSize: number // max context window in characters
}

type ActiveView = "overview" | "materials" | "assistant" | "commands" | "settings"

interface AppState {
  currentCase: Case | null
  fileTree: FileNode[]
  selectedFile: string | null
  fileContent: string
  rightPanelCollapsed: boolean
  activeView: ActiveView
  llmConfig: LlmConfig
  dataVersion: number

  setCurrentCase: (targetCase: Case | null) => void
  setFileTree: (tree: FileNode[]) => void
  setSelectedFile: (path: string | null) => void
  setFileContent: (content: string) => void
  setRightPanelCollapsed: (collapsed: boolean) => void
  setActiveView: (view: ActiveView) => void
  setLlmConfig: (config: LlmConfig) => void
  bumpDataVersion: () => void
}

export const useAppStore = create<AppState>((set) => ({
  currentCase: null,
  fileTree: [],
  selectedFile: null,
  fileContent: "",
  rightPanelCollapsed: false,
  activeView: "overview",
  llmConfig: {
    provider: "openai",
    apiKey: "",
    maxContextSize: 204800,
    model: "",
    ollamaUrl: "http://localhost:11434",
    customEndpoint: "",
  },

  dataVersion: 0,

  setCurrentCase: (currentCase) => set({ currentCase }),
  setFileTree: (fileTree) => set({ fileTree }),
  setSelectedFile: (selectedFile) => set({ selectedFile }),
  setFileContent: (fileContent) => set({ fileContent }),
  setRightPanelCollapsed: (rightPanelCollapsed) => set({ rightPanelCollapsed }),
  setActiveView: (activeView) => set({ activeView }),
  setLlmConfig: (llmConfig) => set({ llmConfig }),
  bumpDataVersion: () => set((state) => ({ dataVersion: state.dataVersion + 1 })),
}))

export type { AppState, ActiveView, LlmConfig }
