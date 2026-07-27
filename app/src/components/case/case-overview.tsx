import { useEffect, useId, useRef, useState, type FormEvent } from "react"
import {
  Archive,
  BriefcaseBusiness,
  FilePenLine,
  Files,
  FolderOpen,
  Loader2,
  NotebookText,
  Pencil,
  type LucideIcon,
} from "lucide-react"
import { listDirectory, updateCaseMetadata } from "@/commands/fs"
import { MemoryPanel } from "@/components/memory/memory-panel"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ScrollArea } from "@/components/ui/scroll-area"
import { saveLastCase } from "@/lib/project-store"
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

const STAT_ICONS: Record<StatCard["key"], LucideIcon> = {
  materials: Files,
  drafts: FilePenLine,
  notes: NotebookText,
  exports: Archive,
}

function countFiles(entries: FileNode[]): number {
  return entries.reduce((sum, entry) => {
    if (!entry.is_dir) {
      return sum + 1
    }

    return sum + countFiles(entry.children ?? [])
  }, 0)
}

function OverviewStatCard({ item }: { item: StatCard }) {
  const Icon = STAT_ICONS[item.key]
  return (
    <div className="min-w-0 rounded-[18px] border border-[var(--skill-border)] bg-[#EEEEEA] px-4 py-3 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] dark:bg-[var(--skill-muted)]">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[11px] text-[var(--skill-muted-foreground)]">{item.label}</span>
        <Icon className="size-3.5 text-[var(--skill-icon)]" aria-hidden="true" />
      </div>
      <div className="mt-1 flex items-baseline gap-1">
        <span className="text-xl font-semibold tabular-nums text-[var(--skill-foreground)]">{item.count}</span>
        <span className="text-[11px] text-[var(--skill-muted-foreground)]">个文件</span>
      </div>
    </div>
  )
}

export function CaseOverview() {
  const instanceId = useId()
  const currentCase = useAppStore((s) => s.currentCase)
  const dataVersion = useAppStore((s) => s.dataVersion)
  const setCurrentCase = useAppStore((s) => s.setCurrentCase)
  const [stats, setStats] = useState(INITIAL_STATS)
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
      className="skills-reference-surface h-full min-h-0 bg-[var(--skill-canvas)] text-[var(--skill-foreground)] [--scroll-fade-color:var(--skill-canvas)]"
    >
      <main className="mx-auto flex w-full max-w-[1120px] flex-col gap-4 px-4 py-4 sm:px-6 lg:px-8">
        <header className="flex min-w-0 flex-col gap-3 border-b border-[var(--skill-border)] pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--skill-icon-surface)] text-[var(--skill-icon)]">
              <BriefcaseBusiness className="size-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-2">
                <h1 className="truncate text-lg font-semibold tracking-tight">{currentCase.name}</h1>
                <Badge variant="muted" size="xs" className="shrink-0">案件总览</Badge>
              </div>
              <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-[var(--skill-muted-foreground)]">
                <FolderOpen className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate" title={currentCase.path}>{currentCase.path}</span>
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2 text-[11px] text-[var(--skill-muted-foreground)]">
            <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
            本地工作区已连接
          </div>
        </header>

        <section className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="案件文件统计">
          {stats.map((item) => <OverviewStatCard key={item.key} item={item} />)}
        </section>

        <div className="grid grid-cols-2 gap-3" aria-label="案件基础信息">
          {CASE_INFO_FIELDS.map((field) => {
            const value = currentCase[field.key]?.trim()
            const isEditing = editingCaseField === field.key
            const inputId = `${instanceId}-case-overview-${field.key}`

            return isEditing ? (
              <form
                key={field.key}
                className="flex min-w-0 items-center gap-3 rounded-xl border border-dashed border-[var(--skill-border)] bg-transparent px-3 py-2.5 focus-within:border-[var(--skill-accent)]/60"
                onSubmit={(event: FormEvent<HTMLFormElement>) => {
                  event.preventDefault()
                  void saveCaseInfo(field.key)
                }}
              >
                <Label htmlFor={inputId} className="shrink-0 text-xs text-[var(--skill-muted-foreground)]">{field.label}</Label>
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
                {savingCaseInfo ? <Loader2 className="size-3.5 shrink-0 animate-spin text-[var(--skill-muted-foreground)]" aria-label="正在保存" /> : null}
              </form>
            ) : (
              <Button
                unstyled
                key={field.key}
                type="button"
                className="flex min-w-0 items-center gap-3 rounded-xl border border-dashed border-[var(--skill-border)] bg-transparent px-3 py-2.5 text-left transition-colors hover:border-[var(--skill-accent)]/60 focus-visible:border-[var(--skill-accent)]/60"
                onClick={() => startEditingCaseInfo(field.key)}
                disabled={savingCaseInfo}
                aria-label={`编辑${field.label}，当前值：${value || "未填写"}`}
              >
                <span className="shrink-0 text-xs text-[var(--skill-muted-foreground)]">{field.label}</span>
                <span className={`min-w-0 flex-1 truncate text-sm ${value ? "font-medium" : "text-[var(--skill-muted-foreground)]"}`}>{value || "未填写"}</span>
                <Pencil className="size-3.5 shrink-0 text-[var(--skill-muted-foreground)]" aria-hidden="true" />
              </Button>
            )
          })}
        </div>

        <MemoryPanel />
      </main>
    </ScrollArea>
  )
}
