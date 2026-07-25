import { useEffect, useRef, useState, type FormEvent } from "react"
import { BriefcaseBusiness, Loader2, Pencil, Timer } from "lucide-react"
import { listDirectory, updateCaseMetadata } from "@/commands/fs"
import { MemoryPanel } from "@/components/memory/memory-panel"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ScrollArea } from "@/components/ui/scroll-area"
import { readEvidenceBook } from "@/lib/evidence-book-store"
import { saveLastCase } from "@/lib/project-store"
import { readTimelineEvents } from "@/lib/timeline-events-persistence"
import { useAppStore } from "@/stores/app-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import type { FileNode } from "@/types/case"

interface StatCard {
  key: "materials" | "drafts" | "notes" | "exports"
  label: string
  count: number
}

type EditableCaseInfoField = "caseNumber" | "caseType"

const CASE_INFO_FIELDS: readonly {
  key: EditableCaseInfoField
  label: string
  placeholder: string
}[] = [
  { key: "caseNumber", label: "案号", placeholder: "请输入案号" },
  { key: "caseType", label: "案由", placeholder: "请输入案由" },
]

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
  const setCurrentCase = useAppStore((s) => s.setCurrentCase)
  const [stats, setStats] = useState(INITIAL_STATS)
  const [evidenceStats, setEvidenceStats] = useState({ groups: 0, entries: 0 })
  const [timelineCount, setTimelineCount] = useState(0)
  const [editingCaseField, setEditingCaseField] = useState<EditableCaseInfoField | null>(null)
  const [caseInfoDraft, setCaseInfoDraft] = useState("")
  const [savingCaseInfo, setSavingCaseInfo] = useState(false)
  const saveRequestRef = useRef(0)
  const saveInFlightRef = useRef(false)
  const skipNextBlurRef = useRef(false)

  useEffect(() => {
    saveRequestRef.current += 1
    saveInFlightRef.current = false
    skipNextBlurRef.current = false
    setEditingCaseField(null)
    setCaseInfoDraft("")
    setSavingCaseInfo(false)
  }, [currentCase?.path])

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

  function startEditingCaseInfo(field: EditableCaseInfoField) {
    if (!currentCase || saveInFlightRef.current) return
    skipNextBlurRef.current = false
    setCaseInfoDraft(currentCase[field] ?? "")
    setEditingCaseField(field)
  }

  function cancelEditingCaseInfo() {
    if (savingCaseInfo) return
    skipNextBlurRef.current = true
    setEditingCaseField(null)
    setCaseInfoDraft("")
  }

  async function saveCaseInfo(field: EditableCaseInfoField) {
    if (
      !currentCase
      || editingCaseField !== field
      || saveInFlightRef.current
    ) {
      return
    }

    const nextValue = caseInfoDraft.trim()
    const currentValue = currentCase[field]?.trim() ?? ""
    if (nextValue === currentValue) {
      setEditingCaseField(null)
      setCaseInfoDraft("")
      return
    }

    const casePath = currentCase.path
    const requestId = ++saveRequestRef.current
    saveInFlightRef.current = true
    setSavingCaseInfo(true)

    try {
      const updatedCase = await updateCaseMetadata(
        casePath,
        field === "caseNumber"
          ? { caseNumber: nextValue }
          : { caseType: nextValue },
      )
      if (
        saveRequestRef.current !== requestId
        || useAppStore.getState().currentCase?.path !== casePath
      ) {
        return
      }

      setCurrentCase(updatedCase)
      setEditingCaseField((current) => current === field ? null : current)
      setCaseInfoDraft("")
      try {
        await saveLastCase(updatedCase)
      } catch (error) {
        showErrorToast(error, { operation: "同步最近案件记录" })
      }
      if (useAppStore.getState().currentCase?.path === casePath) {
        showToast(`${field === "caseNumber" ? "案号" : "案由"}已保存`, "success")
      }
    } catch (error) {
      if (saveRequestRef.current === requestId) {
        showErrorToast(error, { operation: "保存案件信息" })
      }
    } finally {
      if (saveRequestRef.current === requestId) {
        saveInFlightRef.current = false
        setSavingCaseInfo(false)
      }
    }
  }

  if (!currentCase) {
    return null
  }

  return (
    <ScrollArea
      fadeEdges
      className="h-full [--scroll-fade-color:var(--workspace)]"
      viewportClassName="flex p-3 sm:p-4"
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-3">
        <MemoryPanel />

        <div className="grid grid-cols-2 gap-3" aria-label="案件基础信息">
          {CASE_INFO_FIELDS.map((field) => {
            const value = currentCase[field.key]?.trim()
            const isEditing = editingCaseField === field.key
            const inputId = `case-overview-${field.key}`

            return isEditing ? (
              <form
                key={field.key}
                className="flex min-w-0 items-center gap-3 rounded-xl border border-dashed border-border bg-transparent px-3 py-2.5 focus-within:border-emphasis/60"
                onSubmit={(event: FormEvent<HTMLFormElement>) => {
                  event.preventDefault()
                  void saveCaseInfo(field.key)
                }}
              >
                <Label htmlFor={inputId} className="shrink-0 text-xs text-muted-foreground">
                  {field.label}
                </Label>
                <Input
                  id={inputId}
                  value={caseInfoDraft}
                  onChange={(event) => setCaseInfoDraft(event.target.value)}
                  onBlur={() => {
                    if (skipNextBlurRef.current) {
                      skipNextBlurRef.current = false
                      return
                    }
                    void saveCaseInfo(field.key)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault()
                      cancelEditingCaseInfo()
                    }
                  }}
                  placeholder={field.placeholder}
                  autoComplete="off"
                  autoFocus
                  disabled={savingCaseInfo}
                  className="h-6 flex-1 rounded-none border-0 bg-transparent px-0 py-0 font-medium shadow-none focus-visible:ring-0 dark:bg-transparent"
                />
                {savingCaseInfo ? (
                  <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-label="正在保存" />
                ) : null}
              </form>
            ) : (
              <Button
                unstyled
                key={field.key}
                type="button"
                className="flex min-w-0 items-center gap-3 rounded-xl border border-dashed border-border bg-transparent px-3 py-2.5 text-left transition-colors hover:border-emphasis/60 focus-visible:border-emphasis/60"
                onClick={() => startEditingCaseInfo(field.key)}
                disabled={savingCaseInfo}
                aria-label={`编辑${field.label}，当前值：${value || "未填写"}`}
              >
                <span className="shrink-0 text-xs text-muted-foreground">{field.label}</span>
                <span className={`min-w-0 flex-1 truncate text-sm ${value ? "font-medium" : "text-muted-foreground"}`}>
                  {value || "未填写"}
                </span>
                <Pencil className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              </Button>
            )
          })}
        </div>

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
    </ScrollArea>
  )
}
