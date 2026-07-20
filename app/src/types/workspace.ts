export type WorkspaceView =
  | "overview"
  | "search"
  | "assistant"
  | "commands"
  | "workflows"
  | "ocr-cache"
  | "notifications"
  | "evidence"
  | "timeline"
  | "contract-review"
  | "document-desensitization"

export interface WorkspaceViewTab {
  id: string
  type: "view"
  view: WorkspaceView
  title: string
  closable: boolean
}

export interface WorkspaceFileTab {
  id: string
  type: "file"
  path: string
  title: string
  closable: true
}

export type WorkspaceTab = WorkspaceViewTab | WorkspaceFileTab

export interface WorkspaceSessionV1 {
  version: 1
  tabs: WorkspaceTab[]
  activeTabId: string
}

export interface PanelLayoutPercentages {
  left: number
  center: number
  right: number
}

export interface PanelLayoutState {
  version: 1
  layout: PanelLayoutPercentages | null
  leftCollapsed: boolean
  rightCollapsed: boolean
}
