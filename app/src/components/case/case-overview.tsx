import { useEffect, useState } from "react"
import { BriefcaseBusiness, MessageSquare, Search, Timer } from "lucide-react"
import { listDirectory } from "@/commands/fs"
import { MemoryPanel } from "@/components/memory/memory-panel"
import { Button } from "@/components/ui/button"
import { readEvidenceBook } from "@/lib/evidence-book-store"
import { readTimelineEvents } from "@/lib/timeline-events-persistence"
import { useAppStore } from "@/stores/app-store"
import type { FileNode } from "@/types/case"
import { openAssistantWindow } from "@/lib/assistant-window"

interface StatCard {
  key: "materials" | "drafts" | "notes" | "exports"
  label: string
  count: number
}

const INITIAL_STATS: StatCard[] = [
  { key: "materials", label: "材料", count: 0 },
  { key: "drafts", label: "草稿", count: 0 },
  { key: "notes", label: "笔记", count: 0 },
  { key: "exports", label: "导出", count: 0 },
]

function countFiles(entries: FileNode[]): number {
  return entries.reduce((sum, entry) => {
    if (!entry.is_dir) {
      return sum + 1
    }

    return sum + countFiles(entry.children ?? [])
  }, 0)
}

export function CaseOverview() {
  const currentCase = useAppStore((s) => s.currentCase)
  const dataVersion = useAppStore((s) => s.dataVersion)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const [stats, setStats] = useState(INITIAL_STATS)
  const [evidenceStats, setEvidenceStats] = useState({ groups: 0, entries: 0 })
  const [timelineCount, setTimelineCount] = useState(0)

  useEffect(() => {
    if (!currentCase) {
      setStats(INITIAL_STATS)
      setEvidenceStats({ groups: 0, entries: 0 })
      setTimelineCount(0)
      return
    }

    let cancelled = false
    const casePath = currentCase.path

    async function loadStats() {
      const nextStats = await Promise.all(
        INITIAL_STATS.map(async (item) => {
          try {
            const entries = await listDirectory(`${casePath}/${item.key}`)
            return {
              ...item,
              count: countFiles(entries),
            }
          } catch {
            return item
          }
        }),
      )

      if (!cancelled) {
        setStats(nextStats)
      }

      const [evidenceBook, timelineEvents] = await Promise.all([
        readEvidenceBook(casePath),
        readTimelineEvents(casePath),
      ])

      if (!cancelled) {
        setEvidenceStats({
          groups: evidenceBook.groups.length,
          entries: evidenceBook.groups.reduce((sum, group) => sum + group.tableEntries.length, 0),
        })
        setTimelineCount(timelineEvents.length)
      }
    }

    void loadStats()

    return () => {
      cancelled = true
    }
  }, [currentCase, dataVersion])

  if (!currentCase) {
    return null
  }

  return (
    <div className="flex h-full overflow-y-auto p-3 sm:p-4">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-3">
        <MemoryPanel />

        <dl
          className="grid grid-cols-4 divide-x overflow-hidden rounded-xl border bg-card shadow-sm"
          aria-label="案件文件统计"
        >
          {stats.map((item) => (
            <div key={item.key} className="min-w-0 px-2 py-2.5 text-center sm:px-4">
              <dt className="truncate text-[11px] text-muted-foreground sm:text-xs">{item.label}</dt>
              <dd className="mt-0.5 text-lg font-semibold tabular-nums sm:text-xl">{item.count}</dd>
            </div>
          ))}
        </dl>

        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" onClick={() => setActiveView("search")}>
            <Search />
            搜索
          </Button>
          <Button size="sm" variant="outline" onClick={() => void openAssistantWindow()}>
            <MessageSquare />
            AI 助手
          </Button>
          <Button size="sm" variant="outline" onClick={() => setActiveView("evidence")}>
            <BriefcaseBusiness />
            证据册 {evidenceStats.groups} 组 / {evidenceStats.entries} 条
          </Button>
          <Button size="sm" variant="outline" onClick={() => setActiveView("timeline")}>
            <Timer />
            时间线 {timelineCount} 条
          </Button>
        </div>
      </div>
    </div>
  )
}
