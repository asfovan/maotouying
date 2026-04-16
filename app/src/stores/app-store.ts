import { create } from "zustand"
import type { Workspace, FileNode } from "@/types/workspace"

interface LlmConfig {
  provider: "openai" | "anthropic" | "google" | "ollama" | "custom" | "minimax"
  apiKey: string
  model: string
  ollamaUrl: string
  customEndpoint: string
  maxContextSize: number // max context window in characters
}

type ActiveView = "files" | "settings"

interface AppState {
  workspace: Workspace | null
  fileTree: FileNode[]
  selectedFile: string | null
  fileContent: string
  chatExpanded: boolean
  activeView: ActiveView
  llmConfig: LlmConfig
  dataVersion: number

  setWorkspace: (workspace: Workspace | null) => void
  setFileTree: (tree: FileNode[]) => void
  setSelectedFile: (path: string | null) => void
  setFileContent: (content: string) => void
  setChatExpanded: (expanded: boolean) => void
  setActiveView: (view: ActiveView) => void
  setLlmConfig: (config: LlmConfig) => void
  bumpDataVersion: () => void
}

export const useAppStore = create<AppState>((set) => ({
  workspace: null,
  fileTree: [],
  selectedFile: null,
  fileContent: "",
  chatExpanded: false,
  activeView: "files",
  llmConfig: {
    provider: "openai",
    apiKey: "",
    maxContextSize: 204800,
    model: "",
    ollamaUrl: "http://localhost:11434",
    customEndpoint: "",
  },

  dataVersion: 0,

  setWorkspace: (workspace) => set({ workspace }),
  setFileTree: (fileTree) => set({ fileTree }),
  setSelectedFile: (selectedFile) => set({ selectedFile }),
  setFileContent: (fileContent) => set({ fileContent }),
  setChatExpanded: (chatExpanded) => set({ chatExpanded }),
  setActiveView: (activeView) => set({ activeView }),
  setLlmConfig: (llmConfig) => set({ llmConfig }),
  bumpDataVersion: () => set((state) => ({ dataVersion: state.dataVersion + 1 })),
}))

export type { AppState, ActiveView, LlmConfig }
