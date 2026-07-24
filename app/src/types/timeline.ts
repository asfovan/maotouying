export type DateConfidence = "exact" | "approx" | "unknown"

export interface TimelineGeneratedSource {
  path: string
  sourceLocation?: string
  excerpt?: string
}

export interface TimelineEvent {
  id: string
  date: string
  dateConfidence: DateConfidence
  event: string
  parties: string[]
  refs: string[]
  manualRefs?: string[]
  generatedSources?: TimelineGeneratedSource[]
  notes?: string
  createdAt: string
  updatedAt: string
  skillOrigin?: string
}

export interface TimelineData {
  events: TimelineEvent[]
  updatedAt: string
}
