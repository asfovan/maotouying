export type LongDocumentExecutionMode =
  | "ordered-transform"
  | "structured-extract"
  | "map-reduce"

export interface LongDocumentChunk {
  index: number
  start: number
  end: number
  text: string
}

export interface LongDocumentChunkOptions {
  maxChunkChars?: number
  overlapChars?: number
  minBoundaryChars?: number
  semanticMarkdown?: boolean
  trim?: boolean
}

export interface LongDocumentProgress {
  phase: "planning" | "processing" | "merging"
  totalChunks: number
  completedChunks: number
  currentChunk?: number
}

export interface LongDocumentChunkContext {
  signal: AbortSignal
  attempt: number
  totalChunks: number
}

export interface LongDocumentItemBatch<TItem> {
  index: number
  items: readonly TItem[]
  weight: number
}

export interface LongDocumentItemBatchContext {
  signal: AbortSignal
  attempt: number
  totalBatches: number
}
