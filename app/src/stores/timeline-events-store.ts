import { create } from "zustand"
import { readTimelineEvents, writeTimelineEvents } from "@/lib/timeline-events-persistence"
import { showErrorToast } from "@/stores/toast-store"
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

let timelineLoadGeneration = 0

export const useTimelineEventsStore = create<TimelineEventsState>((set, get) => ({
  casePath: null,
  events: [],
  previewFile: null,
  loading: false,
  saving: false,

  async initializeForCase(casePath) {
    const generation = ++timelineLoadGeneration
    set({ casePath, previewFile: null, loading: true })
    try {
      const events = await readTimelineEvents(casePath)
      if (generation === timelineLoadGeneration && get().casePath === casePath) {
        set({ events, loading: false })
      }
    } catch {
      if (generation === timelineLoadGeneration && get().casePath === casePath) {
        set({ events: [], loading: false })
      }
    }
  },

  async reloadEvents() {
    const { casePath } = get()
    if (!casePath) {
      return
    }

    const generation = ++timelineLoadGeneration
    set({ loading: true })
    try {
      const events = await readTimelineEvents(casePath)
      if (generation === timelineLoadGeneration && get().casePath === casePath) {
        set({ events, loading: false })
      }
    } catch {
      if (generation === timelineLoadGeneration && get().casePath === casePath) {
        set({ loading: false })
      }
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
      manualRefs: draft.manualRefs ?? draft.refs,
      generatedSources: draft.generatedSources ?? [],
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
    }
    const next = [...events, newEvent].sort((left, right) => left.date.localeCompare(right.date))

    set({ saving: true })
    try {
      await writeTimelineEvents(casePath, next)
      set({ events: next, saving: false })
    } catch (error) {
      set({ saving: false })
      showErrorToast(error, { operation: "新增时间线事件" })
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
    } catch (error) {
      set({ saving: false })
      showErrorToast(error, { operation: "编辑时间线事件" })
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
    } catch (error) {
      set({ saving: false })
      showErrorToast(error, { operation: "删除时间线事件" })
    }
  },

  setPreviewFile(path) {
    set({ previewFile: path })
  },
}))
