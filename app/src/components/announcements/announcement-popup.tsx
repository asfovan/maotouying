import { useEffect, useMemo, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { MarkdownContentRenderer } from "@/components/markdown/markdown-content-renderer"
import {
  useAnnouncementStore,
  usePendingPopupAnnouncement,
} from "@/stores/announcement-store"
import { useAuthStore } from "@/stores/auth-store"

export function AnnouncementPopup() {
  const pending = usePendingPopupAnnouncement()
  const authenticated = useAuthStore((state) => state.status === "authenticated")
  const dismissPopup = useAnnouncementStore((state) => state.dismissPopup)
  const markRead = useAnnouncementStore((state) => state.markRead)
  const hydrateDismissedPopupIds = useAnnouncementStore(
    (state) => state.hydrateDismissedPopupIds,
  )

  const [acknowledging, setAcknowledging] = useState(false)

  useEffect(() => {
    void hydrateDismissedPopupIds()
  }, [hydrateDismissedPopupIds])

  const open = Boolean(authenticated && pending)
  const pendingId = pending?.id ?? null

  const title = useMemo(() => pending?.title ?? "", [pending?.title])
  const content = useMemo(() => pending?.content ?? "", [pending?.content])

  async function handleAcknowledge() {
    if (!pendingId || acknowledging) return
    setAcknowledging(true)
    try {
      await markRead(pendingId)
    } catch (err) {
      console.warn("[announcements] markRead failed", err)
    }
    try {
      await dismissPopup(pendingId)
    } finally {
      setAcknowledging(false)
    }
  }

  async function handleOpenChange(next: boolean) {
    if (next || !pendingId) return
    if (acknowledging) return
    await dismissPopup(pendingId)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">系统通知</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] overflow-y-auto">
          <MarkdownContentRenderer content={content} />
        </div>
        <DialogFooter>
          <Button
            type="button"
            onClick={() => void handleAcknowledge()}
            disabled={acknowledging}
          >
            我知道了
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
