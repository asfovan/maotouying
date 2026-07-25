import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { UserAnnouncement } from "@/lib/api/announcements"

const mocks = vi.hoisted(() => ({
  state: {
    items: [] as UserAnnouncement[],
    isLoading: false,
    refresh: vi.fn(async () => undefined),
    markAllUnreadRead: vi.fn(async () => undefined),
  },
}))

vi.mock("@/stores/announcement-store", () => ({
  useAnnouncementStore: (
    selector: (state: typeof mocks.state) => unknown,
  ) => selector(mocks.state),
}))

import { AnnouncementsView } from "@/components/announcements/announcements-view"

describe("AnnouncementsView", () => {
  beforeEach(() => {
    mocks.state.items = []
    mocks.state.isLoading = false
    vi.clearAllMocks()
  })

  it("renders the Phase 10 announcement shell and empty state", () => {
    const html = renderToStaticMarkup(<AnnouncementsView />)

    expect(html).toContain("公告")
    expect(html).toContain("产品更新与系统通知")
    expect(html).toContain("0 条")
    expect(html).toContain("暂无公告")
    expect(html).toContain("刷新")
    expect(html).toContain("skills-reference-surface flex h-full min-h-0 min-w-0 flex-col overflow-hidden")
    expect(html).toContain('data-slot="scroll-area"')
    expect(html).toContain("min-h-0 flex-1 [--scroll-fade-color:var(--skill-canvas)]")
    expect(html).toContain('data-slot="scroll-area-fade-start"')
    expect(html).toContain('data-slot="scroll-area-fade-end"')
  })

  it("renders a compact loading state without replacing the fixed header", () => {
    mocks.state.isLoading = true

    const html = renderToStaticMarkup(<AnnouncementsView />)

    expect(html).toContain("公告")
    expect(html).toContain("正在获取公告")
    expect(html).toContain("animate-spin")
    expect(html).not.toContain("暂无公告")
  })

  it("renders announcements as warm neutral content cards", () => {
    mocks.state.items = [
      {
        id: 1,
        title: "版本更新",
        content: "新增 **公告中心**。",
        notify_mode: "silent",
        read_at: "2026-07-24T10:30:00.000Z",
        created_at: "2026-07-24T09:00:00.000Z",
        updated_at: "2026-07-24T09:00:00.000Z",
      },
      {
        id: 2,
        title: "系统维护",
        content: "维护期间本地案件不受影响。",
        notify_mode: "popup",
        read_at: null,
        created_at: "2026-07-23T09:00:00.000Z",
        updated_at: "2026-07-23T09:00:00.000Z",
      },
    ]

    const html = renderToStaticMarkup(<AnnouncementsView />)

    expect(html).toContain("2 条")
    expect(html).toContain("版本更新")
    expect(html).toContain("公告中心")
    expect(html).toContain("系统维护")
    expect(html).toContain("rounded-[20px] border border-[var(--skill-border)]")
    expect(html).not.toContain("ml-24")
  })
})
