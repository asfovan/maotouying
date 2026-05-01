import { useEffect, useState } from "react"
import { FolderOpen, MessageSquare, Scale, BriefcaseBusiness, Timer } from "lucide-react"
import { listDirectory } from "@/commands/fs"
import { MemoryPanel } from "@/components/memory/memory-panel"
import { Button } from "@/components/ui/button"
import { readEvidenceBook } from "@/lib/evidence-book-store"
import { readTimelineEvents } from "@/lib/timeline-events-persistence"
import { useAppStore } from "@/stores/app-store"
import type { FileNode } from "@/types/case"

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
    <div className="flex h-full overflow-y-auto p-8">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
        <div className="rounded-2xl border bg-card p-6 shadow-sm">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <Scale className="h-6 w-6" />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="text-3xl font-semibold tracking-tight">{currentCase.name}</h1>
            </div>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {stats.map((item) => (
            <div key={item.key} className="rounded-2xl border bg-card p-5 shadow-sm">
              <div className="text-sm text-muted-foreground">{item.label}</div>
              <div className="mt-3 text-3xl font-semibold">{item.count}</div>
              <div className="mt-1 text-sm text-muted-foreground">个文件</div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap gap-3">
          <Button onClick={() => setActiveView("materials")}>
            <FolderOpen className="mr-2 h-4 w-4" />
            打开材料
          </Button>
          <Button variant="outline" onClick={() => setActiveView("assistant")}>
            <MessageSquare className="mr-2 h-4 w-4" />
            进入 AI 助手
          </Button>
          <Button variant="outline" onClick={() => setActiveView("evidence")}>
            <BriefcaseBusiness className="mr-2 h-4 w-4" />
            证据册 {evidenceStats.groups} 组 / {evidenceStats.entries} 条
          </Button>
          <Button variant="outline" onClick={() => setActiveView("timeline")}>
            <Timer className="mr-2 h-4 w-4" />
            时间线 {timelineCount} 条
          </Button>
        </div>

        <MemoryPanel />
      </div>
    </div>
  )
}
