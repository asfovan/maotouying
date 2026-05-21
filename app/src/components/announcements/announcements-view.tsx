import { useEffect } from "react"
import { Bell, Loader2 } from "lucide-react"
import { MarkdownContentRenderer } from "@/components/markdown/markdown-content-renderer"
import { useAnnouncementStore } from "@/stores/announcement-store"

function formatTimelineMonthDay(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

function formatTimelineYear(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  return String(date.getFullYear())
}

function formatFullDateTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const yyyy = date.getFullYear()
  const mm = String(date.getMonth() + 1).padStart(2, "0")
  const dd = String(date.getDate()).padStart(2, "0")
  const hh = String(date.getHours()).padStart(2, "0")
  const mi = String(date.getMinutes()).padStart(2, "0")
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`
}

export function AnnouncementsView() {
  const items = useAnnouncementStore((state) => state.items)
  const isLoading = useAnnouncementStore((state) => state.isLoading)
  const refresh = useAnnouncementStore((state) => state.refresh)
  const markAllUnreadRead = useAnnouncementStore((state) => state.markAllUnreadRead)

  useEffect(() => {
    let cancelled = false
    async function run() {
      try {
        await refresh()
      } catch (err) {
        console.warn("[announcements] refresh failed", err)
      }
      if (cancelled) return
      try {
        await markAllUnreadRead()
      } catch (err) {
        console.warn("[announcements] markAllUnreadRead failed", err)
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [refresh, markAllUnreadRead])

  if (isLoading && items.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
        加载中...
      </div>
    )
  }

  if (items.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="max-w-md space-y-3 text-center">
          <Bell className="mx-auto h-8 w-8 text-muted-foreground/40" />
          <h2 className="text-base font-medium text-foreground">暂无通知</h2>
          <p className="text-sm text-muted-foreground">
            后续的产品更新和系统公告会在这里显示。
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="h-full overflow-y-auto px-6 py-8">
      <div className="mx-auto max-w-3xl">
        <header className="mb-8">
          <h1 className="text-xl font-semibold text-foreground">通知</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            来自猫头鹰团队的公告与版本更新
          </p>
        </header>

        <ol className="relative ml-24 sm:ml-28">
          {items.map((item, index) => {
            const isLast = index === items.length - 1
            const dateTitle = new Date(item.created_at).toLocaleString()
            return (
              <li key={item.id} className="relative mb-8 ml-6 last:mb-0">
                <span
                  className="absolute -left-[25px] top-0 h-4 w-0.5 bg-border"
                  aria-hidden="true"
                />
                <span
                  className={`absolute -left-[25px] top-8 w-0.5 bg-border ${
                    isLast ? "bottom-0" : "-bottom-8"
                  }`}
                  aria-hidden="true"
                />

                <div className="absolute -left-[7.75rem] top-4 w-20 text-right sm:-left-[8.75rem] sm:w-24">
                  <time
                    className="block text-sm font-semibold leading-tight text-foreground"
                    title={dateTitle}
                  >
                    {formatTimelineMonthDay(item.created_at)}
                  </time>
                  <span className="mt-0.5 block text-xs leading-tight text-muted-foreground">
                    {formatTimelineYear(item.created_at)}
                  </span>
                </div>

                <span
                  className="absolute -left-[27px] top-[21px] h-1.5 w-1.5 rounded-full bg-primary"
                  aria-hidden="true"
                />

                <article
                  className={`rounded-lg border bg-card p-5 shadow-sm transition-all hover:shadow-md ${
                    item.read_at ? "opacity-90" : ""
                  }`}
                >
                  <header className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <h2 className="text-base font-semibold text-foreground">
                      {item.title}
                    </h2>
                    <time
                      className="shrink-0 text-xs text-muted-foreground"
                      title={dateTitle}
                    >
                      {formatFullDateTime(item.created_at)}
                    </time>
                  </header>

                  <MarkdownContentRenderer content={item.content} />

                  {item.read_at ? (
                    <footer className="mt-4 border-t pt-3 text-xs text-muted-foreground">
                      已读时间：{formatFullDateTime(item.read_at)}
                    </footer>
                  ) : null}
                </article>
              </li>
            )
          })}
        </ol>
      </div>
    </div>
  )
}
