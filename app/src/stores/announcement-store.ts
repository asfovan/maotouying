import { create } from "zustand"
import {
  listAnnouncements,
  markAnnouncementRead,
  type UserAnnouncement,
} from "@/lib/api/announcements"
import {
  loadDismissedAnnouncementPopupIds,
  saveDismissedAnnouncementPopupIds,
} from "@/lib/project-store"

interface AnnouncementStore {
  items: UserAnnouncement[]
  isLoading: boolean
  lastFetchedAt: number | null
  dismissedPopupIds: number[]
  dismissedHydrated: boolean

  refresh: () => Promise<void>
  markRead: (id: number) => Promise<void>
  markAllUnreadRead: () => Promise<void>
  dismissPopup: (id: number) => Promise<void>
  hydrateDismissedPopupIds: () => Promise<void>
  reset: () => void
}

function nowIso() {
  return new Date().toISOString()
}

export const useAnnouncementStore = create<AnnouncementStore>((set, get) => ({
  items: [],
  isLoading: false,
  lastFetchedAt: null,
  dismissedPopupIds: [],
  dismissedHydrated: false,

  refresh: async () => {
    if (get().isLoading) return
    set({ isLoading: true })
    try {
      const data = await listAnnouncements({})
      const sorted = [...data].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      )
      set({ items: sorted, lastFetchedAt: Date.now() })
    } finally {
      set({ isLoading: false })
    }
  },

  markRead: async (id: number) => {
    const existing = get().items.find((item) => item.id === id)
    if (!existing || existing.read_at) return
    await markAnnouncementRead(id)
    const readAt = nowIso()
    set((state) => ({
      items: state.items.map((item) =>
        item.id === id ? { ...item, read_at: readAt } : item,
      ),
    }))
  },

  markAllUnreadRead: async () => {
    const unread = get().items.filter((item) => !item.read_at)
    if (unread.length === 0) return
    const results = await Promise.allSettled(
      unread.map((item) =>
        markAnnouncementRead(item.id).then(() => item.id),
      ),
    )
    const successIds = new Set<number>()
    for (const result of results) {
      if (result.status === "fulfilled") {
        successIds.add(result.value)
      } else {
        console.warn("[announcements] markRead failed", result.reason)
      }
    }
    if (successIds.size === 0) return
    const readAt = nowIso()
    set((state) => ({
      items: state.items.map((item) =>
        successIds.has(item.id) ? { ...item, read_at: readAt } : item,
      ),
    }))
  },

  dismissPopup: async (id: number) => {
    const current = get().dismissedPopupIds
    if (current.includes(id)) return
    const next = [...current, id]
    set({ dismissedPopupIds: next })
    try {
      await saveDismissedAnnouncementPopupIds(next)
    } catch (err) {
      console.warn("[announcements] persist dismissed popup ids failed", err)
    }
  },

  hydrateDismissedPopupIds: async () => {
    if (get().dismissedHydrated) return
    try {
      const ids = await loadDismissedAnnouncementPopupIds()
      set({ dismissedPopupIds: ids, dismissedHydrated: true })
    } catch (err) {
      console.warn("[announcements] hydrate dismissed popup ids failed", err)
      set({ dismissedHydrated: true })
    }
  },

  reset: () => {
    set({ items: [], lastFetchedAt: null, isLoading: false })
  },
}))

export const useUnreadAnnouncementCount = () =>
  useAnnouncementStore((state) => state.items.filter((item) => !item.read_at).length)

export const usePendingPopupAnnouncement = () =>
  useAnnouncementStore((state) => {
    if (!state.dismissedHydrated) return null
    return (
      state.items.find(
        (item) =>
          item.notify_mode === "popup" &&
          !item.read_at &&
          !state.dismissedPopupIds.includes(item.id),
      ) ?? null
    )
  })
