export type DateConfidence = "exact" | "approx" | "unknown"

export interface TimelineEvent {
  id: string
  date: string
  dateConfidence: DateConfidence
  event: string
  parties: string[]
  refs: string[]
  notes?: string
  createdAt: string
  updatedAt: string
  skillOrigin?: string
}

export interface TimelineData {
  events: TimelineEvent[]
  updatedAt: string
}
