export interface MemoryItem {
  id: string
  kind: "summary" | "decision" | "followup" | "note"
  content: string
  relatedPaths?: string[]
  createdAt: string
  updatedAt: string
}

export interface WorkspaceMemory {
  items: MemoryItem[]
}
