import { create } from "zustand"
import { readTimelineEvents, writeTimelineEvents } from "@/lib/timeline-events-persistence"
import type { TimelineEvent } from "@/types/timeline"

interface TimelineEventsState {
  casePath: string | null
  events: TimelineEvent[]
  previewFile: string | null
  loading: boolean
  saving: boolean
  initializeForCase: (casePath: string) => Promise<void>
  reloadEvents: () => Promise<void>
  addEvent: (draft: Omit<TimelineEvent, "id" | "createdAt" | "updatedAt">) => Promise<void>
  updateEvent: (id: string, patch: Partial<Omit<TimelineEvent, "id" | "createdAt">>) => Promise<void>
  removeEvent: (id: string) => Promise<void>
  setPreviewFile: (path: string | null) => void
}

export const useTimelineEventsStore = create<TimelineEventsState>((set, get) => ({
  casePath: null,
  events: [],
  previewFile: null,
  loading: false,
  saving: false,

  async initializeForCase(casePath) {
    set({ casePath, previewFile: null, loading: true })
    try {
      const events = await readTimelineEvents(casePath)
      set({ events, loading: false })
    } catch {
      set({ events: [], loading: false })
    }
  },

  async reloadEvents() {
    const { casePath } = get()
    if (!casePath) {
      return
    }

    set({ loading: true })
    try {
      const events = await readTimelineEvents(casePath)
      set({ events, loading: false })
    } catch {
      set({ loading: false })
    }
  },

  async addEvent(draft) {
    const { casePath, events } = get()
    if (!casePath) {
      return
    }

    const now = new Date().toISOString()
    const newEvent: TimelineEvent = {
      ...draft,
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
    }
    const next = [...events, newEvent].sort((left, right) => left.date.localeCompare(right.date))

    set({ saving: true })
    try {
      await writeTimelineEvents(casePath, next)
      set({ events: next, saving: false })
    } catch {
      set({ saving: false })
    }
  },

  async updateEvent(id, patch) {
    const { casePath, events } = get()
    if (!casePath) {
      return
    }

    const next = events
      .map((event) => (
        event.id === id
          ? { ...event, ...patch, updatedAt: new Date().toISOString() }
          : event
      ))
      .sort((left, right) => left.date.localeCompare(right.date))

    set({ saving: true })
    try {
      await writeTimelineEvents(casePath, next)
      set({ events: next, saving: false })
    } catch {
      set({ saving: false })
    }
  },

  async removeEvent(id) {
    const { casePath, events } = get()
    if (!casePath) {
      return
    }

    const next = events.filter((event) => event.id !== id)

    set({ saving: true })
    try {
      await writeTimelineEvents(casePath, next)
      set({ events: next, saving: false })
    } catch {
      set({ saving: false })
    }
  },

  setPreviewFile(path) {
    set({ previewFile: path })
  },
}))
