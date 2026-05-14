import { useEffect, useRef } from "react"
import { useAnnouncementStore } from "@/stores/announcement-store"
import { useAuthStore } from "@/stores/auth-store"

const POLL_INTERVAL_MS = 60_000

export function AnnouncementPoller() {
  const authenticated = useAuthStore((state) => state.status === "authenticated")
  const refresh = useAnnouncementStore((state) => state.refresh)
  const reset = useAnnouncementStore((state) => state.reset)
  const hydrateDismissedPopupIds = useAnnouncementStore(
    (state) => state.hydrateDismissedPopupIds,
  )

  const inflightRef = useRef(false)

  useEffect(() => {
    if (!authenticated) {
      reset()
      return
    }

    let cancelled = false

    async function tick() {
      if (inflightRef.current) return
      inflightRef.current = true
      try {
        await refresh()
      } catch (err) {
        console.warn("[announcements] poll refresh failed", err)
      } finally {
        inflightRef.current = false
      }
    }

    void hydrateDismissedPopupIds()
    if (!cancelled) {
      void tick()
    }

    const intervalId = window.setInterval(() => {
      if (cancelled) return
      void tick()
    }, POLL_INTERVAL_MS)

    function handleFocus() {
      void tick()
    }
    window.addEventListener("focus", handleFocus)

    return () => {
      cancelled = true
      window.clearInterval(intervalId)
      window.removeEventListener("focus", handleFocus)
    }
  }, [authenticated, refresh, reset, hydrateDismissedPopupIds])

  return null
}
