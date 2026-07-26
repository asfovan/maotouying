export type MemoryScope = "global" | "case"

export interface MemoryTarget {
  scope: MemoryScope
  casePath?: string
  userId?: number
}

export interface MemoryDocument {
  scope: MemoryScope
  path: string
  content: string
  revision: string
}

export interface MemoryWriteResult {
  document: MemoryDocument
  previousRevision: string
  updatedAt: string
  bytesWritten: number
}

export interface MemoryPromptResult {
  prompt: string
  tokenCount: number
  globalTruncated: boolean
  caseTruncated: boolean
}
