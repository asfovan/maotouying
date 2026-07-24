import { useEffect, useMemo, useState } from "react"
import { Bell, Check, LoaderCircle } from "lucide-react"
import {
  Dialog,
  DialogBody,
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
      <DialogContent
        size="md"
        className="skills-reference-surface gap-0 rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] p-0 text-[var(--skill-foreground)] shadow-[0_20px_60px_rgb(31_38_33_/_16%)]"
      >
        <DialogHeader className="flex-row items-start gap-3 px-5 py-4 pr-14">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[var(--skill-icon-surface)] text-[var(--skill-icon)]">
            <Bell className="size-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 pt-0.5">
            <p className="text-[10px] font-medium tracking-[0.14em] text-[var(--skill-muted-foreground)]">猫头鹰公告</p>
            <DialogTitle className="mt-1 break-words text-sm font-semibold leading-5">{title}</DialogTitle>
          </div>
          <DialogDescription className="sr-only">系统通知</DialogDescription>
        </DialogHeader>
        <DialogBody className="border-y border-[var(--skill-border)] bg-[var(--skill-canvas)] px-5 py-5">
          <div className="[&_h1]:text-xl [&_h2]:text-lg [&_h3]:text-base [&_pre]:rounded-xl [&_table]:text-[11px]">
            <MarkdownContentRenderer content={content} />
          </div>
        </DialogBody>
        <DialogFooter className="mx-0 mb-0 rounded-b-[22px] border-t-0 bg-[var(--skill-card)] px-5 py-3">
          <Button
            type="button"
            onClick={() => void handleAcknowledge()}
            disabled={acknowledging}
            className="h-8 rounded-full bg-[var(--skill-accent)] px-4 text-xs text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
          >
            {acknowledging ? (
              <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Check className="size-3.5" aria-hidden="true" />
            )}
            {acknowledging ? "确认中" : "我知道了"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
