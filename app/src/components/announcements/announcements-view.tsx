import { useCallback, useEffect } from "react"
import { Bell, CalendarDays, LoaderCircle, RefreshCw } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { MarkdownContentRenderer } from "@/components/markdown/markdown-content-renderer"
import { useAnnouncementStore } from "@/stores/announcement-store"

function formatAnnouncementDateTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const year = date.getFullYear()
  const month = date.getMonth() + 1
  const day = date.getDate()
  const hour = String(date.getHours()).padStart(2, "0")
  const minute = String(date.getMinutes()).padStart(2, "0")
  return `${year}年${month}月${day}日 ${hour}:${minute}`
}

export function AnnouncementsView() {
  const items = useAnnouncementStore((state) => state.items)
  const isLoading = useAnnouncementStore((state) => state.isLoading)
  const refresh = useAnnouncementStore((state) => state.refresh)
  const markAllUnreadRead = useAnnouncementStore((state) => state.markAllUnreadRead)

  const refreshAnnouncements = useCallback(async (isCancelled?: () => boolean) => {
    try {
      await refresh()
    } catch (error) {
      console.warn("[announcements] refresh failed", error)
    }
    if (isCancelled?.()) return
    try {
      await markAllUnreadRead()
    } catch (error) {
      console.warn("[announcements] markAllUnreadRead failed", error)
    }
  }, [markAllUnreadRead, refresh])

  useEffect(() => {
    let cancelled = false
    void refreshAnnouncements(() => cancelled)
    return () => {
      cancelled = true
    }
  }, [refreshAnnouncements])

  return (
    <div className="skills-reference-surface flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-[var(--skill-canvas)] text-[var(--skill-foreground)]">
      <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-[var(--skill-border)] px-4 py-2.5 sm:px-6">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-[var(--skill-icon-surface)] text-[var(--skill-icon)]">
            <Bell className="size-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-semibold tracking-tight">公告</h1>
            <p className="truncate text-[11px] leading-4 text-[var(--skill-muted-foreground)]">
              产品更新与系统通知
            </p>
          </div>
          <Badge variant="muted" size="sm" className="shrink-0">
            {items.length} 条
          </Badge>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void refreshAnnouncements()}
          disabled={isLoading}
          className="h-8 rounded-full border border-[var(--skill-accent)] bg-transparent px-3 text-[11px] text-[var(--skill-accent)] shadow-none hover:border-[var(--skill-accent)] hover:bg-[var(--skill-accent-soft)] hover:text-[var(--skill-accent)]"
        >
          <RefreshCw className={isLoading ? "size-3.5 animate-spin" : "size-3.5"} aria-hidden="true" />
          刷新
        </Button>
      </header>

      <ScrollArea
        fadeEdges
        className="min-h-0 flex-1 [--scroll-fade-color:var(--skill-canvas)]"
      >
        <div className="mx-auto w-full max-w-[980px] px-4 py-4 sm:px-6 lg:px-8">
          {isLoading && items.length === 0 ? (
            <div className="flex min-h-64 items-center justify-center">
              <div className="rounded-[18px] border border-[var(--skill-border)] bg-[var(--skill-card)] px-6 py-7 text-center shadow-[0_1px_2px_rgb(31_38_33_/_3%)]">
                <LoaderCircle className="mx-auto size-5 animate-spin text-[var(--skill-accent)]" aria-hidden="true" />
                <p className="mt-2 text-xs font-medium">正在获取公告</p>
                <p className="mt-1 text-[11px] text-[var(--skill-muted-foreground)]">请稍候</p>
              </div>
            </div>
          ) : items.length === 0 ? (
            <div className="flex min-h-64 items-center justify-center">
              <div className="max-w-sm rounded-[18px] border border-dashed border-[var(--skill-border-strong)] bg-[#F2EEE6] px-6 py-8 text-center dark:bg-[var(--skill-card)]">
                <Bell className="mx-auto size-5 text-[var(--skill-muted-foreground)]" aria-hidden="true" />
                <p className="mt-2 text-xs font-medium">暂无公告</p>
                <p className="mt-1 text-[11px] leading-5 text-[var(--skill-muted-foreground)]">
                  后续的产品更新和系统通知会在这里显示。
                </p>
              </div>
            </div>
          ) : (
            <ol className="grid min-w-0 gap-3">
              {items.map((item) => (
                <li key={item.id} className="min-w-0">
                  <article className="overflow-hidden rounded-[20px] border border-[var(--skill-border)] bg-[var(--skill-card)] shadow-[0_1px_2px_rgb(31_38_33_/_4%)]">
                    <header className="flex min-w-0 flex-col gap-2 border-b border-[var(--skill-border)] px-4 py-3.5 sm:flex-row sm:items-start sm:justify-between sm:px-5">
                      <h2 className="min-w-0 break-words text-sm font-semibold leading-5">
                        {item.title}
                      </h2>
                      <time className="flex shrink-0 items-center gap-1.5 text-[11px] leading-5 tabular-nums text-[var(--skill-muted-foreground)]">
                        <CalendarDays className="size-3.5" aria-hidden="true" />
                        {formatAnnouncementDateTime(item.created_at)}
                      </time>
                    </header>

                    <div className="px-4 py-4 sm:px-5 [&_h1]:text-xl [&_h2]:text-lg [&_h3]:text-base [&_pre]:rounded-xl [&_table]:text-[11px]">
                      <MarkdownContentRenderer content={item.content} />
                    </div>
                  </article>
                </li>
              ))}
            </ol>
          )}
        </div>
      </ScrollArea>
    </div>
  )
}
