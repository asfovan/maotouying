import { Input } from "@/components/ui/input"
import { useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Crosshair,
  FilePen,
  FileSearch,
  Minus,
  NotebookPen,
  Pencil,
  Plus,
  RefreshCw,
} from "lucide-react"
import { EvidenceActionIconButton } from "@/components/evidence/evidence-action-icon-button"
import {
  EvidenceEntryEditDialog,
  type EvidenceEntryEditMode,
  type EvidenceEntryEditPatch,
} from "@/components/evidence/evidence-entry-edit-dialog"
import { MarkdownContent } from "@/components/markdown/markdown-content"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import type { EvidenceCatalogTarget } from "@/lib/evidence-catalog"
import { formatEvidenceReferences } from "@/lib/evidence-display"
import { getEntryEffectivePageNumbers } from "@/lib/evidence-page-numbers"
import { cn } from "@/lib/utils"
import { useEvidenceBookStore } from "@/stores/evidence-book-store"
import type { EvidenceBook, EvidenceGroup, EvidenceTableEntry } from "@/types/evidence"

const SOURCE_OPTIONS = ["自有", "第三方", "其他"] as const
const SOURCE_COLUMN_WIDTH = "9rem"
type SourceOption = (typeof SOURCE_OPTIONS)[number]

function isSourceOption(value: string): value is SourceOption {
  return SOURCE_OPTIONS.includes(value as SourceOption)
}

interface EntryDraft {
  number: string
  name: string
  datesText: string
  source: string
}

interface EntrySavePatch {
  number: string
  name: string
  dates: string[]
  source: SourceOption | undefined
}

interface EvidenceBookResultsProps {
  book: EvidenceBook
  canMutate: boolean
  mutationDisabledReason?: string
  matchReport: string | null
  activeView: EvidenceBookResultsView
  focusTarget: (EvidenceCatalogTarget & { requestId: number }) | null
  onUpdateEntry: (
    groupId: string,
    entryId: string,
    patch: Partial<Omit<EvidenceTableEntry, "id" | "proofItemId">>,
  ) => Promise<void>
  onAddEntry: (groupId: string, afterEntryId: string) => Promise<void>
  onRemoveEntry: (groupId: string, entryId: string) => Promise<void>
  onRerunGroupMatching: (group: EvidenceGroup) => void
  onStartFileBinding: () => void
}

export type EvidenceBookResultsView = "table" | "report"

interface EvidenceBookResultsActionsProps {
  activeView: EvidenceBookResultsView
  canMutate: boolean
  mutationDisabledReason?: string
  onActiveViewChange: (view: EvidenceBookResultsView) => void
  onExport: (target: "drafts" | "notes") => Promise<void>
  onRerunMatching: () => void
}

function createEntryDraft(entry: EvidenceTableEntry): EntryDraft {
  return {
    number: entry.number,
    name: entry.name,
    datesText: entry.dates.join("、"),
    source: entry.source ?? "",
  }
}

function splitPageNumberSegments(pageNumbers: string | undefined) {
  return (pageNumbers ?? "")
    .split(/[、,，]+/)
    .map((segment) => segment.trim())
    .filter(Boolean)
}

function buildEntrySavePatch(entry: EvidenceTableEntry, draft: EntryDraft): EntrySavePatch {
  const nextNumber = draft.number.trim() || entry.number
  const nextDates = draft.datesText
    .split(/[、,，]+/)
    .map((value) => value.trim())
    .filter(Boolean)

  return {
    number: nextNumber,
    name: draft.name.trim(),
    dates: nextDates,
    source: isSourceOption(draft.source) ? draft.source : undefined,
  }
}

function hasSameValues(left: string[], right: string[]) {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

function hasEntrySavePatchChanges(entry: EvidenceTableEntry, patch: EntrySavePatch) {
  return (
    patch.number !== entry.number ||
    patch.name !== entry.name ||
    !hasSameValues(patch.dates, entry.dates) ||
    patch.source !== entry.source
  )
}

const INPUT_CLS =
  "h-8 w-full rounded-lg border border-[var(--skill-border)] bg-[var(--skill-canvas)] px-2 text-xs shadow-none outline-none focus-visible:border-[var(--skill-accent)]/45 focus-visible:ring-[var(--skill-accent)]/20 md:text-xs"

function blurInputOnEnter(event: React.KeyboardEvent<HTMLInputElement>) {
  if (event.key !== "Enter" || event.nativeEvent.isComposing) {
    return
  }

  event.preventDefault()
  event.currentTarget.blur()
}

export function EvidenceBookResultsActions({
  activeView,
  canMutate,
  mutationDisabledReason,
  onActiveViewChange,
  onExport,
  onRerunMatching,
}: EvidenceBookResultsActionsProps) {
  const [exportingTarget, setExportingTarget] = useState<"drafts" | "notes" | null>(null)

  async function handleExport(target: "drafts" | "notes") {
    setExportingTarget(target)
    try {
      await onExport(target)
    } finally {
      setExportingTarget(null)
    }
  }

  return (
    <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
      <Tabs
        value={activeView}
        onValueChange={(value) => onActiveViewChange(value as EvidenceBookResultsView)}
        className="gap-0"
      >
        <TabsList className="relative h-8 rounded-full bg-[var(--skill-muted)] p-0.5" aria-label="证据表结果视图">
          <TabsIndicator className="rounded-full bg-[var(--skill-card)] shadow-[0_1px_3px_rgb(31_38_33_/_10%)]" />
          <ResultTab value="table">表格</ResultTab>
          <ResultTab value="report">匹配报告</ResultTab>
        </TabsList>
      </Tabs>
      <DropdownMenu>
        <DropdownMenuTrigger
          type="button"
          disabled={exportingTarget !== null}
          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--skill-border)] bg-[var(--skill-card)] px-3 text-xs font-medium outline-none transition-colors hover:bg-[var(--skill-muted)] focus-visible:ring-2 focus-visible:ring-[var(--skill-accent)]/35 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {exportingTarget ? "导出中…" : "保存与导出"}
          <ChevronDown className="size-3.5" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-40">
          <DropdownMenuItem className="text-xs" onClick={() => void handleExport("drafts")}>
            <FilePen className="size-4" aria-hidden="true" />
            导出到草稿
          </DropdownMenuItem>
          <DropdownMenuItem className="text-xs" onClick={() => void handleExport("notes")}>
            <NotebookPen className="size-4" aria-hidden="true" />
            导出到笔记
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        type="button"
        size="sm"
        className="h-8 rounded-full bg-[var(--skill-accent)] px-4 text-xs text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
        onClick={onRerunMatching}
        disabled={!canMutate}
        tooltip={!canMutate ? mutationDisabledReason : "重新匹配全部证据组"}
        tooltipSide="bottom"
      >
        <RefreshCw className="size-3.5" aria-hidden="true" />
        重新匹配
      </Button>
    </div>
  )
}

export function EvidenceBookResults({
  book,
  canMutate,
  mutationDisabledReason,
  matchReport,
  activeView,
  focusTarget,
  onUpdateEntry,
  onAddEntry,
  onRemoveEntry,
  onRerunGroupMatching,
  onStartFileBinding,
}: EvidenceBookResultsProps) {
  const casePath = useEvidenceBookStore((state) => state.casePath)
  const cleanupStaleReferences = useEvidenceBookStore((state) => state.cleanupStaleReferences)
  const fileSyncStatus = useEvidenceBookStore((state) => state.fileSyncStatus)
  const bindingTargetEntry = useEvidenceBookStore((state) => state.bindingTargetEntry)
  const setBindingTargetEntry = useEvidenceBookStore((state) => state.setBindingTargetEntry)
  const entryRowRefs = useRef(new Map<string, HTMLTableRowElement>())
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [entryDrafts, setEntryDrafts] = useState<Record<string, EntryDraft>>({})
  const [highlightedEntryId, setHighlightedEntryId] = useState<string | null>(null)
  const [editingEntry, setEditingEntry] = useState<{
    groupId: string
    entry: EvidenceTableEntry
    mode: EvidenceEntryEditMode
  } | null>(null)
  const [cleaningStale, setCleaningStale] = useState(false)
  const [untrackedFilesDialogOpen, setUntrackedFilesDialogOpen] = useState(false)
  const [stalePathsExpanded, setStalePathsExpanded] = useState(false)

  useEffect(() => {
    if (!canMutate) {
      setEditingEntry(null)
      setBindingTargetEntry(null)
    }
  }, [canMutate, setBindingTargetEntry])

  useEffect(() => {
    setEntryDrafts(
      Object.fromEntries(
        book.groups
          .flatMap((group) => group.tableEntries)
          .map((entry) => [entry.id, createEntryDraft(entry)]),
      ),
    )
  }, [book])

  useEffect(() => {
    if (!focusTarget || activeView !== "table") {
      return
    }

    const targetExists = book.groups.some(
      (group) => group.id === focusTarget.groupId && group.tableEntries.some((entry) => entry.id === focusTarget.entryId),
    )
    if (!targetExists) {
      return
    }

    setCollapsedGroups((current) =>
      current[focusTarget.groupId]
        ? { ...current, [focusTarget.groupId]: false }
        : current,
    )

    let innerFrame = 0
    let highlightTimer = 0
    const outerFrame = window.requestAnimationFrame(() => {
      innerFrame = window.requestAnimationFrame(() => {
        const targetRow = entryRowRefs.current.get(focusTarget.entryId)
        if (!targetRow) {
          return
        }

        targetRow.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" })
        setHighlightedEntryId(focusTarget.entryId)
        highlightTimer = window.setTimeout(() => {
          setHighlightedEntryId((current) => current === focusTarget.entryId ? null : current)
        }, 2400)
      })
    })

    return () => {
      window.cancelAnimationFrame(outerFrame)
      if (innerFrame) {
        window.cancelAnimationFrame(innerFrame)
      }
      if (highlightTimer) {
        window.clearTimeout(highlightTimer)
      }
    }
  }, [activeView, focusTarget])

  const stats = useMemo(() => {
    const proofItems = book.groups.flatMap((group) => group.proofItems)
    return {
      matched: proofItems.filter((item) => item.status === "matched").length,
      placeholder: book.groups.flatMap((group) => group.tableEntries).filter((entry) => entry.isPlaceholder).length,
      total: proofItems.length,
    }
  }, [book])
  const stalePathSet = useMemo(() => new Set(fileSyncStatus?.stalePaths ?? []), [fileSyncStatus])
  const hasStalePaths = (fileSyncStatus?.stalePaths.length ?? 0) > 0
  const untrackedFiles = fileSyncStatus?.untrackedFiles ?? []
  const summaryStats = [
    { label: "证明条目", value: stats.total },
    { label: "已匹配", value: stats.matched },
    { label: "待补充", value: stats.placeholder },
  ]
  function updateDraft(entryId: string, updates: Partial<EntryDraft>) {
    if (!canMutate) {
      return
    }
    setEntryDrafts((current) => ({
      ...current,
      [entryId]: { ...(current[entryId] ?? {}), ...updates },
    }))
  }

  async function handleSaveEntry(groupId: string, entry: EvidenceTableEntry) {
    if (!canMutate) return
    const draft = entryDrafts[entry.id] ?? createEntryDraft(entry)
    const patch = buildEntrySavePatch(entry, draft)
    if (!hasEntrySavePatchChanges(entry, patch)) {
      return
    }

    await onUpdateEntry(groupId, entry.id, patch)
  }

  async function handleSourceChange(groupId: string, entry: EvidenceTableEntry, value: string) {
    if (!canMutate) return
    updateDraft(entry.id, { source: value })
    await onUpdateEntry(groupId, entry.id, {
      source: isSourceOption(value) ? value : undefined,
    })
  }

  function openEntryDialog(
    groupId: string,
    entry: EvidenceTableEntry,
    mode: EvidenceEntryEditMode,
  ) {
    if (!canMutate) {
      return
    }
    setEditingEntry({ groupId, entry, mode })
  }

  async function handleSaveDetail(patch: EvidenceEntryEditPatch) {
    if (!editingEntry || !canMutate) return
    const { groupId, entry } = editingEntry
    const currentEntry =
      book.groups.find((g) => g.id === groupId)?.tableEntries.find((e) => e.id === entry.id) ?? entry
    if ("content" in patch) {
      const nextIsPlaceholder = !(
        currentEntry.name &&
        currentEntry.name !== "待补充" &&
        patch.content.trim() &&
        currentEntry.filePaths.length > 0
      )
      await onUpdateEntry(groupId, entry.id, {
        content: patch.content,
        isPlaceholder: nextIsPlaceholder,
      })
      return
    }

    await onUpdateEntry(groupId, entry.id, {
      manualPageNumbers: patch.manualPageNumbers,
    })
  }

  async function handleCleanupStaleReferences() {
    if (!casePath || !canMutate || cleaningStale) {
      return
    }

    setCleaningStale(true)
    try {
      await cleanupStaleReferences(casePath)
    } finally {
      setCleaningStale(false)
    }
  }

  function renderGroupTable(group: EvidenceGroup) {
    const collapsed = collapsedGroups[group.id] === true
    const hasMatchingResults = group.tableEntries.length > 0

    return (
      <section
        key={group.id}
        className="overflow-hidden rounded-[22px] border border-[var(--skill-border)] bg-[#F6F4EF] shadow-[0_1px_2px_rgb(31_38_33_/_3%)] dark:bg-[var(--skill-card)]"
      >
        <div className="border-b border-[var(--skill-border)] px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <Button
              unstyled
              type="button"
              onClick={() =>
                setCollapsedGroups((current) => ({
                  ...current,
                  [group.id]: !collapsed,
                }))
              }
              className="flex min-w-0 flex-1 items-start gap-3 rounded-xl text-left"
            >
              <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-[var(--skill-muted)] text-[var(--skill-muted-foreground)]">
                {collapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold">第 {group.groupNumber} 组</h2>
                  <Badge variant="muted" size="xs">{group.tableEntries.length} 条证据</Badge>
                </div>
                <div className="mt-1 whitespace-pre-wrap text-xs leading-5 text-[var(--skill-muted-foreground)]">
                  {group.proves || "未填写证明对象"}
                </div>
              </div>
            </Button>
            <div className="flex shrink-0 items-center gap-1">
              <EvidenceActionIconButton
                icon={hasMatchingResults ? RefreshCw : FileSearch}
                label={hasMatchingResults ? "重新匹配本组" : "匹配本组"}
                onClick={() => onRerunGroupMatching(group)}
                disabled={!canMutate}
                disabledReason={mutationDisabledReason}
              />
            </div>
          </div>
          {!collapsed && group.proofItems.length > 0 && (
            <ol className="mt-3 grid gap-1 rounded-[14px] bg-[#F2EEE6] px-3 py-2 text-[11px] leading-5 text-[var(--skill-muted-foreground)] md:grid-cols-2 dark:bg-[var(--skill-muted)]">
              {group.proofItems.map((item) => (
                <li key={item.id} className="min-w-0 truncate">
                  <span className="mr-1 font-medium text-[var(--skill-foreground)]">{item.sequence}.</span>{item.content}
                </li>
              ))}
            </ol>
          )}
        </div>

        {!collapsed && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[var(--skill-muted)] text-left text-[11px] font-medium text-[var(--skill-muted-foreground)]">
                <tr>
                  <th className="w-28 whitespace-nowrap px-3 py-2.5">编号</th>
                  <th className="min-w-[210px] px-3 py-2.5">证据名称</th>
                  <th className="min-w-[280px] px-3 py-2.5">内容及证明对象</th>
                  <th className="whitespace-nowrap px-3 py-2.5" style={{ width: SOURCE_COLUMN_WIDTH }}>
                    来源
                  </th>
                </tr>
              </thead>
              <tbody>
                {group.tableEntries.flatMap((entry) => {
                  const draft = entryDrafts[entry.id] ?? createEntryDraft(entry)
                  const effectivePageNumbers = getEntryEffectivePageNumbers(entry)
                  const isBindingTarget =
                    bindingTargetEntry?.groupId === group.id && bindingTargetEntry.entryId === entry.id
                  const hasStalePath = entry.filePaths.some((filePath) => stalePathSet.has(filePath))

                  return [
                    // ─── Data row ───────────────────────────────────────────
                    <tr
                      key={entry.id}
                      ref={(node) => {
                        if (node) {
                          entryRowRefs.current.set(entry.id, node)
                        } else {
                          entryRowRefs.current.delete(entry.id)
                        }
                      }}
                      className={cn(
                        "border-t border-[var(--skill-border)] align-top transition-colors duration-500 hover:bg-[var(--skill-muted)]/45",
                        entry.isPlaceholder && "bg-amber-50/70 dark:bg-amber-950/10",
                        isBindingTarget && "bg-[var(--skill-accent-soft)] hover:bg-[var(--skill-accent-soft)]",
                        highlightedEntryId === entry.id && "bg-[#E8EFEA] hover:bg-[#E8EFEA] dark:bg-[var(--skill-accent-soft)] dark:hover:bg-[var(--skill-accent-soft)]",
                      )}
                    >
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <Button
                            unstyled
                            type="button"
                            onClick={() => void onRemoveEntry(group.id, entry.id)}
                            disabled={!canMutate}
                            className="shrink-0 rounded-full p-1 text-[var(--skill-muted-foreground)] hover:bg-destructive/10 hover:text-destructive"
                            tooltip={!canMutate ? mutationDisabledReason : "删除此条目"}
                          >
                            <Minus className="size-3.5" aria-hidden="true" />
                          </Button>
                          <Button
                            unstyled
                            type="button"
                            onClick={() => {
                              if (isBindingTarget) {
                                setBindingTargetEntry(null)
                                return
                              }

                              setBindingTargetEntry({ groupId: group.id, entryId: entry.id })
                              onStartFileBinding()
                            }}
                            disabled={!canMutate}
                            className={cn(
                              "shrink-0 rounded-full p-1 transition-colors",
                              isBindingTarget
                                ? "bg-[var(--skill-accent)] text-[var(--skill-accent-foreground)]"
                                : "text-[var(--skill-muted-foreground)] hover:bg-[var(--skill-muted)] hover:text-[var(--skill-foreground)]",
                            )}
                            tooltip={!canMutate
                              ? mutationDisabledReason
                              : isBindingTarget
                                ? "取消当前目标条目"
                                : "为当前条目绑定证据文件"}
                          >
                            <Crosshair className="size-3.5" aria-hidden="true" />
                          </Button>
                          {entry.isPlaceholder && (
                            <span className="shrink-0 text-amber-600" aria-label="待补充条目">
                              <AlertTriangle className="size-3.5" aria-hidden="true" />
                            </span>
                          )}
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Input
                                  value={draft.number}
                                  onChange={(e) => updateDraft(entry.id, { number: e.target.value })}
                                  onBlur={() => void handleSaveEntry(group.id, entry)}
                                  disabled={!canMutate}
                                  className="h-7 w-14 cursor-pointer rounded-lg border-transparent bg-transparent px-1 text-xs font-semibold shadow-none focus:cursor-text focus-visible:border-[var(--skill-border)] focus-visible:bg-[var(--skill-canvas)] md:text-xs"
                                />
                              }
                            />
                            <TooltipContent>点击编辑</TooltipContent>
                          </Tooltip>
                        </div>
                      </td>

                      <td className="px-3 py-2.5">
                        <div className="space-y-2">
                          <Input
                            value={draft.name}
                            onChange={(e) => updateDraft(entry.id, { name: e.target.value })}
                            onBlur={() => void handleSaveEntry(group.id, entry)}
                            onKeyDown={blurInputOnEnter}
                            disabled={!canMutate}
                            className={INPUT_CLS}
                            placeholder="证据名称"
                          />

                          <div className="w-full rounded-lg px-2 py-1">
                            {entry.filePaths.length > 0 ? (
                              <span className="flex items-start gap-1.5">
                                {hasStalePath && (
                                  <span aria-label="该条目包含失效引用">
                                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden="true" />
                                  </span>
                                )}
                                <span className="whitespace-pre-wrap font-mono text-[11px] leading-5 text-[var(--skill-muted-foreground)]">
                                  {formatEvidenceReferences(entry.filePaths, "\n")}
                                </span>
                              </span>
                            ) : (
                              <span className="text-[11px] text-[var(--skill-muted-foreground)]">
                                点击左侧目标模式中的加号绑定文件…
                              </span>
                            )}
                          </div>

                          <Input
                            value={draft.datesText}
                            onChange={(e) => updateDraft(entry.id, { datesText: e.target.value })}
                            onBlur={() => void handleSaveEntry(group.id, entry)}
                            onKeyDown={blurInputOnEnter}
                            disabled={!canMutate}
                            className={cn(INPUT_CLS, "text-[var(--skill-muted-foreground)]")}
                            placeholder="日期（如 2021.9.6，多个顿号分隔）"
                          />
                        </div>
                      </td>

                      <td className="px-3 py-2.5">
                        <Button
                          unstyled
                          type="button"
                          onClick={() => openEntryDialog(group.id, entry, "content")}
                          disabled={!canMutate}
                          className="min-h-8 w-full rounded-lg border border-transparent px-2 py-1.5 text-left hover:border-[var(--skill-border)] hover:bg-[var(--skill-muted)]"
                          tooltip={!canMutate ? mutationDisabledReason : "点击编辑内容及证明对象"}
                        >
                          {entry.content ? (
                            <span className="block whitespace-pre-wrap break-words text-xs leading-5">
                              {entry.content}
                            </span>
                          ) : (
                            <span className="flex items-center gap-1 text-[11px] text-[var(--skill-muted-foreground)]">
                              <Pencil className="size-3" aria-hidden="true" />
                              添加内容摘要…
                            </span>
                          )}
                        </Button>
                      </td>

                      <td className="px-3 py-2.5" style={{ width: SOURCE_COLUMN_WIDTH }}>
                        <div className="space-y-2">
                          <Select
                            value={draft.source}
                            onValueChange={(value) => void handleSourceChange(group.id, entry, String(value ?? ""))}
                            disabled={!canMutate}
                          >
                            <SelectTrigger className="w-full">
                              <SelectValue placeholder="—" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="">—</SelectItem>
                              {SOURCE_OPTIONS.map((opt) => (
                                <SelectItem key={opt} value={opt}>
                                  {opt}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>

                          <div className="border-t border-[var(--skill-border)] pt-2">
                            <div className="mb-1.5 flex items-center justify-between gap-1">
                              <span className="text-[10px] text-[var(--skill-muted-foreground)]">装册页码</span>
                              {entry.manualPageNumbers ? (
                                <Badge variant="muted" size="xs">手动</Badge>
                              ) : null}
                            </div>
                            {effectivePageNumbers ? (
                              <Button
                                unstyled
                                type="button"
                                onClick={() => openEntryDialog(group.id, entry, "pageNumbers")}
                                disabled={!canMutate}
                                className="flex min-h-7 w-full flex-wrap items-center gap-1 rounded-lg border border-transparent px-1.5 py-1 text-left hover:border-[var(--skill-border)] hover:bg-[var(--skill-muted)]"
                                tooltip={!canMutate
                                  ? mutationDisabledReason
                                  : entry.manualPageNumbers
                                    ? "当前为手工页码；点击调整或恢复自动页码"
                                    : "由装册顺序自动生成；点击可手工调整"}
                              >
                                {splitPageNumberSegments(effectivePageNumbers).map((segment) => (
                                  <Badge key={segment} variant="primary" size="xs">
                                    {segment}
                                  </Badge>
                                ))}
                              </Button>
                            ) : (
                              <Tooltip>
                                <TooltipTrigger
                                  render={
                                    <Badge variant="muted" size="xs" className="cursor-help">
                                      待自动生成
                                    </Badge>
                                  }
                                />
                                <TooltipContent side="left" className="max-w-64 text-[11px] leading-5">
                                  生成目录或装册时会按当前装册顺序自动计算，无需填写。
                                </TooltipContent>
                              </Tooltip>
                            )}
                          </div>
                        </div>
                      </td>

                    </tr>,

                    <tr key={`ins-${entry.id}`}>
                      <td colSpan={4} className="h-5 p-0">
                        <Button
                          unstyled
                          type="button"
                          onClick={() => void onAddEntry(group.id, entry.id)}
                          disabled={!canMutate}
                          className="flex h-5 w-full items-center justify-start pl-5 text-[var(--skill-muted-foreground)] hover:bg-[var(--skill-muted)] hover:text-[var(--skill-accent)]"
                          tooltip={!canMutate ? mutationDisabledReason : "在此处插入新行"}
                        >
                          <Plus className="size-3" aria-hidden="true" />
                        </Button>
                      </td>
                    </tr>,
                  ]
                })}

                {group.tableEntries.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-xs text-[var(--skill-muted-foreground)]">
                      <div className="space-y-3">
                        <div>该组尚未生成证据表条目。</div>
                        <Button
                          unstyled
                          type="button"
                          onClick={() => void onAddEntry(group.id, "")}
                          disabled={!canMutate}
                          tooltip={!canMutate ? mutationDisabledReason : "手工添加条目"}
                          className="inline-flex items-center gap-1 rounded-full border border-dashed border-[var(--skill-border-strong)] bg-[var(--skill-card)] px-3 py-1.5 text-xs hover:border-[var(--skill-accent)] hover:text-[var(--skill-accent)]"
                        >
                          <Plus className="size-3.5" aria-hidden="true" />
                          手工添加条目
                        </Button>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    )
  }

  // Find the current entry object from book (for dialog reactivity)
  const editingEntryLive = editingEntry
    ? (book.groups
        .find((g) => g.id === editingEntry.groupId)
        ?.tableEntries.find((e) => e.id === editingEntry.entry.id) ?? editingEntry.entry)
    : null

  return (
    <TooltipProvider delay={250}>
      <ScrollArea
        fadeEdges
        className="skills-reference-surface h-full min-h-0 bg-[var(--skill-canvas)] text-[var(--skill-foreground)] [--scroll-fade-color:var(--skill-canvas)]"
      >
        <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-4 px-4 py-4 sm:px-6 lg:px-8">
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="匹配结果概览">
            {summaryStats.map((item) => <ResultStat key={item.label} label={item.label} value={item.value} />)}
            <ResultStat
              label="未被引用"
              value={untrackedFiles.length}
              onClick={untrackedFiles.length > 0 ? () => setUntrackedFilesDialogOpen(true) : undefined}
            />
          </section>

          {hasStalePaths ? (
            <SyncIssue
              icon={AlertTriangle}
              label={`${fileSyncStatus!.stalePaths.length} 个已移除文件仍被证据表引用`}
              expanded={stalePathsExpanded}
              onToggle={() => setStalePathsExpanded((current) => !current)}
              paths={fileSyncStatus!.stalePaths}
              warning
              action={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 rounded-full px-3 text-[11px] text-amber-800 dark:text-amber-300"
                  onClick={() => void handleCleanupStaleReferences()}
                  disabled={!canMutate || cleaningStale}
                  tooltip={!canMutate ? mutationDisabledReason : undefined}
                >
                  {cleaningStale ? "清理中…" : "一键清理"}
                </Button>
              }
            />
          ) : null}

          {activeView === "table" ? (
            <div className="space-y-3">
              {book.groups.map((group) => renderGroupTable(group))}
            </div>
          ) : (
            <section className="rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] p-5 shadow-[0_1px_2px_rgb(31_38_33_/_3%)]">
              {matchReport ? (
                <MarkdownContent content={matchReport} />
              ) : (
                <div className="rounded-[16px] border border-dashed border-[var(--skill-border-strong)] bg-[var(--skill-muted)] px-6 py-10 text-center text-xs text-[var(--skill-muted-foreground)]">还没有匹配报告。</div>
              )}
            </section>
          )}
        </div>
      </ScrollArea>

      <Dialog open={untrackedFilesDialogOpen} onOpenChange={setUntrackedFilesDialogOpen}>
        <DialogContent size="lg" className="skills-reference-surface gap-0 bg-[#FAF9F5] p-0 text-[var(--skill-foreground)] dark:bg-[var(--skill-card)]">
          <DialogHeader className="border-b border-[var(--skill-border)] px-5 py-4 pr-12">
            <DialogTitle>未被引用的证据文件</DialogTitle>
            <DialogDescription className="text-xs leading-5 text-[var(--skill-muted-foreground)]">
              共 {untrackedFiles.length} 个文件尚未被任何证据条目引用。
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="p-5">
            <ul className="max-h-[52vh] space-y-2 overflow-y-auto pr-1">
              {untrackedFiles.map((path) => (
                <li
                  key={path}
                  className="break-all rounded-[14px] bg-[#F2EEE6] px-3.5 py-2.5 font-mono text-[11px] leading-5 text-[var(--skill-muted-foreground)] dark:bg-[var(--skill-muted)]"
                >
                  {path}
                </li>
              ))}
            </ul>
          </DialogBody>
        </DialogContent>
      </Dialog>

      <EvidenceEntryEditDialog
        open={editingEntry !== null}
        onOpenChange={(open) => {
          if (!open) setEditingEntry(null)
        }}
        entry={editingEntryLive}
        mode={editingEntry?.mode ?? "content"}
        onSave={handleSaveDetail}
      />
    </TooltipProvider>
  )
}

function ResultTab({ value, children }: { value: EvidenceBookResultsView; children: React.ReactNode }) {
  return (
    <TabsTrigger
      value={value}
      className="z-10 h-7 flex-none rounded-full px-3 text-xs text-[var(--skill-muted-foreground)] data-active:bg-transparent data-active:text-[var(--skill-foreground)] data-active:shadow-none"
    >
      {children}
    </TabsTrigger>
  )
}

function ResultStat({
  label,
  value,
  onClick,
}: {
  label: string
  value: number
  onClick?: () => void
}) {
  const className = cn(
    "rounded-[16px] border border-[var(--skill-border)] bg-[#EEEEEA] px-3.5 py-2.5 text-left shadow-[0_1px_2px_rgb(31_38_33_/_3%)] dark:bg-[var(--skill-muted)]",
    onClick && "transition-colors hover:bg-[#E7E4DB] dark:hover:bg-[var(--skill-muted-hover)]",
  )
  const content = (
    <>
      <p className="text-[10px] text-[var(--skill-muted-foreground)]">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
    </>
  )

  if (onClick) {
    return (
      <Button unstyled type="button" className={className} onClick={onClick} aria-label={`查看${label}文件列表`}>
        {content}
      </Button>
    )
  }

  return (
    <div className={className}>{content}</div>
  )
}

function SyncIssue({
  icon: Icon,
  label,
  expanded,
  onToggle,
  paths,
  warning = false,
  action,
}: {
  icon: typeof AlertTriangle
  label: string
  expanded: boolean
  onToggle: () => void
  paths: string[]
  warning?: boolean
  action?: React.ReactNode
}) {
  return (
    <section
      className={cn(
        "rounded-[16px] border px-3.5 py-3",
        warning
          ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/20 dark:text-amber-300"
          : "border-[var(--skill-border)] bg-[var(--skill-muted)] text-[var(--skill-muted-foreground)]",
      )}
    >
      <Button unstyled type="button" onClick={onToggle} className="flex w-full items-start gap-2 text-left text-xs leading-5">
        <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1">{label}</span>
        {expanded ? <ChevronDown className="mt-0.5 size-3.5 shrink-0" /> : <ChevronRight className="mt-0.5 size-3.5 shrink-0" />}
      </Button>
      {expanded ? (
        <div className="mt-2 border-t border-current/15 pt-2">
          {action ? <div className="mb-2">{action}</div> : null}
          <div className="max-h-32 space-y-1 overflow-y-auto">
            {paths.map((path) => <p key={path} className="break-all font-mono text-[10px] leading-4">{path}</p>)}
          </div>
        </div>
      ) : null}
    </section>
  )
}
