import { Input } from "@/components/ui/input"
import { useEffect, useMemo, useState } from "react"
import { AlertTriangle, ChevronDown, ChevronRight, Crosshair, FilePen, Info, Minus, NotebookPen, Pencil, Plus, RefreshCw } from "lucide-react"
import { EvidenceActionIconButton } from "@/components/evidence/evidence-action-icon-button"
import { EvidenceEntryEditDialog } from "@/components/evidence/evidence-entry-edit-dialog"
import { MarkdownContent } from "@/components/markdown/markdown-content"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { TooltipProvider } from "@/components/ui/tooltip"
import { formatEvidenceReferences } from "@/lib/evidence-display"
import { getEntryEffectivePageNumbers } from "@/lib/evidence-page-numbers"
import { cn } from "@/lib/utils"
import { useEvidenceBookStore } from "@/stores/evidence-book-store"
import type { EvidenceBook, EvidenceGroup, EvidenceTableEntry } from "@/types/evidence"

const SOURCE_OPTIONS = ["自有", "第三方", "其他"] as const
const SOURCE_COLUMN_WIDTH = `calc(${Math.max(...SOURCE_OPTIONS.map((option) => option.length))}em + 2.75rem)`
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
  matchReport: string | null
  onUpdateEntry: (
    groupId: string,
    entryId: string,
    patch: Partial<Omit<EvidenceTableEntry, "id" | "proofItemId">>,
  ) => Promise<void>
  onAddEntry: (groupId: string, afterEntryId: string) => Promise<void>
  onRemoveEntry: (groupId: string, entryId: string) => Promise<void>
  onExport: (target: "drafts" | "notes") => Promise<void>
  onRerunMatching: () => void
  onRerunGroupMatching: (group: EvidenceGroup) => void
}

type ResultsTab = "table" | "report"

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
  "h-auto w-full rounded border border-input bg-background px-2 py-1.5 text-sm outline-none focus:ring-1 focus:ring-ring"

export function EvidenceBookResults({
  book,
  matchReport,
  onUpdateEntry,
  onAddEntry,
  onRemoveEntry,
  onExport,
  onRerunMatching,
  onRerunGroupMatching,
}: EvidenceBookResultsProps) {
  const casePath = useEvidenceBookStore((state) => state.casePath)
  const cleanupStaleReferences = useEvidenceBookStore((state) => state.cleanupStaleReferences)
  const fileSyncStatus = useEvidenceBookStore((state) => state.fileSyncStatus)
  const bindingTargetEntry = useEvidenceBookStore((state) => state.bindingTargetEntry)
  const setBindingTargetEntry = useEvidenceBookStore((state) => state.setBindingTargetEntry)
  const [activeTab, setActiveTab] = useState<ResultsTab>("table")
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [entryDrafts, setEntryDrafts] = useState<Record<string, EntryDraft>>({})
  const [exportingTarget, setExportingTarget] = useState<"drafts" | "notes" | null>(null)
  const [editingEntry, setEditingEntry] = useState<{ groupId: string; entry: EvidenceTableEntry } | null>(null)
  const [cleaningStale, setCleaningStale] = useState(false)
  const [untrackedFilesExpanded, setUntrackedFilesExpanded] = useState(false)
  const [stalePathsExpanded, setStalePathsExpanded] = useState(false)

  useEffect(() => {
    setEntryDrafts(
      Object.fromEntries(
        book.groups
          .flatMap((group) => group.tableEntries)
          .map((entry) => [entry.id, createEntryDraft(entry)]),
      ),
    )
  }, [book])

  const stats = useMemo(() => {
    const proofItems = book.groups.flatMap((group) => group.proofItems)
    return {
      matched: proofItems.filter((item) => item.status === "matched").length,
      placeholder: book.groups.flatMap((group) => group.tableEntries).filter((entry) => entry.isPlaceholder).length,
      total: proofItems.length,
    }
  }, [book])
  const bindingTargetLive = bindingTargetEntry
    ? (book.groups
        .find((group) => group.id === bindingTargetEntry.groupId)
        ?.tableEntries.find((entry) => entry.id === bindingTargetEntry.entryId) ?? null)
    : null
  const stalePathSet = useMemo(() => new Set(fileSyncStatus?.stalePaths ?? []), [fileSyncStatus])
  const bindingTargetStaleCount = bindingTargetLive
    ? bindingTargetLive.filePaths.filter((filePath) => stalePathSet.has(filePath)).length
    : 0
  const hasStalePaths = (fileSyncStatus?.stalePaths.length ?? 0) > 0
  const hasUntrackedFiles = (fileSyncStatus?.untrackedFiles.length ?? 0) > 0
  const summaryStats = [
    { label: "证明条目", value: stats.total },
    { label: "已匹配", value: stats.matched },
    { label: "待补充", value: stats.placeholder },
  ]
  const sidebarInfoItems = summaryStats

  function updateDraft(entryId: string, updates: Partial<EntryDraft>) {
    setEntryDrafts((current) => ({
      ...current,
      [entryId]: { ...(current[entryId] ?? {}), ...updates },
    }))
  }

  async function handleSaveEntry(groupId: string, entry: EvidenceTableEntry) {
    const draft = entryDrafts[entry.id] ?? createEntryDraft(entry)
    const patch = buildEntrySavePatch(entry, draft)
    if (!hasEntrySavePatchChanges(entry, patch)) {
      return
    }

    await onUpdateEntry(groupId, entry.id, patch)
  }

  async function handleSourceChange(groupId: string, entry: EvidenceTableEntry, value: string) {
    updateDraft(entry.id, { source: value })
    await onUpdateEntry(groupId, entry.id, {
      source: isSourceOption(value) ? value : undefined,
    })
  }

  function openEntryDialog(groupId: string, entry: EvidenceTableEntry) {
    setEditingEntry({ groupId, entry })
  }

  async function handleSaveDetail(patch: { content: string; manualPageNumbers: string | undefined }) {
    if (!editingEntry) return
    const { groupId, entry } = editingEntry
    const currentEntry =
      book.groups.find((g) => g.id === groupId)?.tableEntries.find((e) => e.id === entry.id) ?? entry
    const nextIsPlaceholder = !(
      currentEntry.name &&
      currentEntry.name !== "待补充" &&
      patch.content.trim() &&
      currentEntry.filePaths.length > 0
    )
    await onUpdateEntry(groupId, entry.id, {
      content: patch.content,
      manualPageNumbers: patch.manualPageNumbers,
      isPlaceholder: nextIsPlaceholder,
    })
  }

  async function handleCleanupStaleReferences() {
    if (!casePath || cleaningStale) {
      return
    }

    setCleaningStale(true)
    try {
      await cleanupStaleReferences(casePath)
    } finally {
      setCleaningStale(false)
    }
  }

  async function handleExport(target: "drafts" | "notes") {
    setExportingTarget(target)
    try {
      await onExport(target)
    } finally {
      setExportingTarget(null)
    }
  }

  function renderGroupTable(group: EvidenceGroup) {
    const collapsed = collapsedGroups[group.id] === true

    return (
      <section key={group.id} className="rounded-2xl border bg-card shadow-sm">
        <div className="border-b px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <Button unstyled
              variant="ghost"
              type="button"
              onClick={() =>
                setCollapsedGroups((current) => ({
                  ...current,
                  [group.id]: !collapsed,
                }))
              }
              className="flex min-w-0 flex-1 items-start gap-3 text-left"
            >
              <span className="mt-1 text-muted-foreground">
                {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </span>
              <div className="min-w-0">
                <h2 className="text-xl font-semibold">第 {group.groupNumber} 组</h2>
                <div className="mt-2 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
                  证明对象：{group.proves || "未填写"}
                </div>
              </div>
            </Button>
            <div className="flex shrink-0 items-center gap-1">
              <EvidenceActionIconButton
                icon={RefreshCw}
                label="重新匹配本组"
                onClick={() => onRerunGroupMatching(group)}
              />
            </div>
          </div>
          {!collapsed && group.proofItems.length > 0 && (
            <ol className="mt-3 space-y-1 text-sm leading-6 text-muted-foreground">
              {group.proofItems.map((item) => (
                <li key={item.id}>
                  {item.sequence}. {item.content}
                </li>
              ))}
            </ol>
          )}
        </div>

        {!collapsed && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-left text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 whitespace-nowrap w-28">编号</th>
                  <th className="px-4 py-3 min-w-[200px]">证据名称</th>
                  <th className="px-4 py-3 min-w-[280px]">内容及证明对象</th>
                  <th className="px-4 py-3 whitespace-nowrap" style={{ width: SOURCE_COLUMN_WIDTH }}>
                    来源
                  </th>
                  <th className="px-4 py-3 min-w-[160px] w-40">页码</th>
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
                      className={cn(
                        "border-t align-top",
                        entry.isPlaceholder && "bg-orange-50/60 dark:bg-orange-950/10",
                        isBindingTarget && "bg-muted",
                      )}
                    >
                      {/* 编号 */}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <Button unstyled
                            variant="ghost"
                            type="button"
                            onClick={() => void onRemoveEntry(group.id, entry.id)}
                            className="shrink-0 rounded p-0.5 text-muted-foreground/50 hover:text-destructive"
                            tooltip="删除此条目"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </Button>
                          <Button unstyled
                            variant="ghost"
                            type="button"
                            onClick={() =>
                              setBindingTargetEntry(
                                isBindingTarget ? null : { groupId: group.id, entryId: entry.id },
                              )
                            }
                            className={cn(
                              "shrink-0 rounded p-0.5 transition-colors",
                              isBindingTarget
                                ? "text-emphasis"
                                : "text-muted-foreground/50 hover:text-emphasis",
                            )}
                            tooltip={isBindingTarget ? "取消当前目标条目" : "设为当前目标条目"}
                          >
                            <Crosshair className="h-3.5 w-3.5" />
                          </Button>
                          {entry.isPlaceholder && (
                            <span className="shrink-0 text-orange-500" title="待补充">⚠</span>
                          )}
                          <Input
                            value={draft.number}
                            onChange={(e) => updateDraft(entry.id, { number: e.target.value })}
                            onBlur={() => void handleSaveEntry(group.id, entry)}
                            className="h-auto w-14 rounded border border-transparent bg-transparent px-1 py-0.5 text-sm font-medium text-foreground outline-none focus:border-input focus:bg-background"
                          />
                        </div>
                      </td>

                      {/* 证据名称（名称 + 文件列表 + 日期） */}
                      <td className="px-4 py-3">
                        <div className="space-y-2">
                          <Input
                            value={draft.name}
                            onChange={(e) => updateDraft(entry.id, { name: e.target.value })}
                            onBlur={() => void handleSaveEntry(group.id, entry)}
                            className={INPUT_CLS}
                            placeholder="证据名称"
                          />

                          <div className="w-full rounded border border-transparent px-2 py-1">
                            {entry.filePaths.length > 0 ? (
                              <span className="flex items-start gap-1.5">
                                {hasStalePath && (
                                  <span title="该条目包含失效引用">
                                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-500" />
                                  </span>
                                )}
                                <span className="font-mono text-xs text-muted-foreground">
                                  {formatEvidenceReferences(entry.filePaths, "\n")}
                                </span>
                              </span>
                            ) : (
                              <span className="text-xs text-muted-foreground/60">
                                点击左侧目标模式中的加号绑定文件…
                              </span>
                            )}
                          </div>

                          <Input
                            value={draft.datesText}
                            onChange={(e) => updateDraft(entry.id, { datesText: e.target.value })}
                            onBlur={() => void handleSaveEntry(group.id, entry)}
                            className={cn(INPUT_CLS, "text-xs text-muted-foreground")}
                            placeholder="日期（如 2021.9.6，多个顿号分隔）"
                          />
                        </div>
                      </td>

                      {/* 内容及证明对象 — 只读展示，点击打开编辑对话框 */}
                      <td className="px-4 py-3">
                        <Button unstyled
                          variant="ghost"
                          type="button"
                          onClick={() => openEntryDialog(group.id, entry)}
                          className="w-full rounded border border-transparent px-2 py-1 text-left hover:border-input hover:bg-surface-hover"
                          tooltip="点击编辑内容和页码"
                        >
                          {entry.content ? (
                            <span className="block whitespace-pre-wrap break-words text-sm leading-6 text-foreground">
                              {entry.content}
                            </span>
                          ) : (
                            <span className="flex items-center gap-1 text-xs text-muted-foreground/60">
                              <Pencil className="h-3 w-3" />
                              添加内容摘要…
                            </span>
                          )}
                        </Button>
                      </td>

                      {/* 来源 */}
                      <td className="px-4 py-3">
                        <Select
                          value={draft.source}
                          onValueChange={(value) => void handleSourceChange(group.id, entry, String(value ?? ""))}
                        >
                          <SelectTrigger className="w-full" style={{ width: SOURCE_COLUMN_WIDTH }}>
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
                      </td>

                      {/* 页码 */}
                      <td className="px-4 py-3">
                        <Button unstyled
                          variant="ghost"
                          type="button"
                          onClick={() => openEntryDialog(group.id, entry)}
                          className="w-full rounded border border-transparent px-2 py-1 text-left hover:border-input hover:bg-surface-hover"
                          tooltip="点击编辑页码"
                        >
                          {effectivePageNumbers ? (
                            <span className="flex flex-wrap gap-1.5">
                              {splitPageNumberSegments(effectivePageNumbers).map((segment) => (
                                <Badge key={segment} variant="primary">
                                  {segment}
                                </Badge>
                              ))}
                            </span>
                          ) : (
                            <span className="flex items-center gap-1 text-xs text-muted-foreground/60">
                              <Pencil className="h-3 w-3" />
                              填写页码…
                            </span>
                          )}
                        </Button>
                      </td>
                    </tr>,

                    // ─── Insert separator ────────────────────────────────────
                    <tr key={`ins-${entry.id}`}>
                      <td colSpan={5} className="h-4 p-0">
                        <Button unstyled
                          variant="ghost"
                          type="button"
                          onClick={() => void onAddEntry(group.id, entry.id)}
                          className="flex h-4 w-full items-center justify-start pl-5 text-muted-foreground/50 hover:text-emphasis"
                          tooltip="在此处插入新行"
                        >
                          <Plus className="h-3 w-3" />
                        </Button>
                      </td>
                    </tr>,
                  ]
                })}

                {group.tableEntries.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-sm text-muted-foreground">
                      <div className="space-y-3">
                        <div>该组尚未生成证据表条目。</div>
                        <Button unstyled
                          variant="ghost"
                          type="button"
                          onClick={() => void onAddEntry(group.id, "")}
                          className="inline-flex items-center gap-1 rounded border border-dashed px-3 py-1.5 text-sm text-muted-foreground hover:border-primary hover:text-emphasis"
                        >
                          <Plus className="h-3.5 w-3.5" />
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
      <div className="h-full overflow-y-auto p-8">
        <div className="grid w-full gap-6 xl:grid-cols-[18rem_minmax(0,1fr)]">
          <div className="space-y-6 self-start xl:sticky xl:top-8">
            <section className="rounded-2xl border bg-card p-4 shadow-sm">
              <div className="grid grid-cols-2 gap-3">
                <Button
                  type="button"
                  size="sm"
                  variant={activeTab === "report" ? "default" : "outline"}
                  className="justify-start"
                  onClick={() => setActiveTab((current) => (current === "report" ? "table" : "report"))}
                >
                  {activeTab === "report" ? "返回表格" : "匹配报告"}
                </Button>
                <Button type="button" size="sm" variant="outline" className="justify-start" onClick={onRerunMatching}>
                  <RefreshCw className="h-4 w-4" />
                  继续匹配
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="justify-start"
                  onClick={() => void handleExport("drafts")}
                  disabled={exportingTarget !== null}
                >
                  <FilePen className="h-4 w-4" />
                  {exportingTarget === "drafts" ? "导出中..." : "导出到草稿"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="justify-start"
                  onClick={() => void handleExport("notes")}
                  disabled={exportingTarget !== null}
                >
                  <NotebookPen className="h-4 w-4" />
                  {exportingTarget === "notes" ? "导出中..." : "导出到笔记"}
                </Button>
              </div>
            </section>

            <section className="rounded-2xl border bg-card p-4 shadow-sm">
              <div className="space-y-3 text-sm">
                <div className="text-sm font-medium text-foreground">当前文件绑定目标</div>
                {bindingTargetLive ? (
                  <>
                    <div className="break-words font-medium text-foreground">
                      {bindingTargetLive.number || "未编号"} {bindingTargetLive.name || "未命名条目"}
                    </div>
                    <div className="text-xs leading-5 text-muted-foreground">
                      {bindingTargetStaleCount > 0
                        ? `包含 ${bindingTargetStaleCount} 个失效引用，建议先清理。`
                        : "点击左侧文件行前的图标按钮，可绑定文件或将其移除。"}
                    </div>
                    <div className="grid gap-2">
                      {bindingTargetStaleCount > 0 ? (
                        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-400">
                          <div className="flex items-start gap-2">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                            <div className="space-y-2">
                              <div>当前目标包含 {bindingTargetStaleCount} 个失效引用，建议先清理。</div>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 justify-start px-2 text-[11px] text-amber-700 hover:bg-amber-100 hover:text-amber-800 dark:text-amber-400 dark:hover:bg-amber-900/40 dark:hover:text-amber-300"
                                onClick={() => void handleCleanupStaleReferences()}
                                disabled={cleaningStale}
                              >
                                {cleaningStale ? "清理中..." : "清理全部失效引用"}
                              </Button>
                            </div>
                          </div>
                        </div>
                      ) : null}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="justify-start"
                        onClick={() => setBindingTargetEntry(null)}
                      >
                        清除目标
                      </Button>
                    </div>
                  </>
                ) : (
                  <div className="space-y-2 text-muted-foreground">
                    <div>未选择目标条目。</div>
                    <div className="text-xs leading-5">点击左侧文件行前的图标按钮，可绑定文件或将其移除。</div>
                  </div>
                )}
              </div>
            </section>

            {hasUntrackedFiles ? (
              <section className="rounded-2xl border bg-card p-4 shadow-sm">
                <Button unstyled
                  variant="ghost"
                  type="button"
                  onClick={() => setUntrackedFilesExpanded((current) => !current)}
                  className="flex w-full items-start gap-2 text-left text-xs leading-5 text-muted-foreground"
                >
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="min-w-0 flex-1">
                    {fileSyncStatus!.untrackedFiles.length} 个文件尚未被任何证据条目引用
                  </span>
                  <span className="mt-0.5 shrink-0 text-muted-foreground">
                    {untrackedFilesExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  </span>
                </Button>

                {untrackedFilesExpanded ? (
                  <div className="mt-3 border-t pt-3">
                    <div className="space-y-1">
                      {fileSyncStatus!.untrackedFiles.map((filePath) => (
                        <div key={filePath} className="font-mono text-xs leading-5 text-muted-foreground">
                          {filePath}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </section>
            ) : null}

            {hasStalePaths ? (
              <section className="rounded-2xl border bg-card p-4 shadow-sm">
                <Button unstyled
                  variant="ghost"
                  type="button"
                  onClick={() => setStalePathsExpanded((current) => !current)}
                  className="flex w-full items-start gap-2 text-left text-xs leading-5 text-amber-700 dark:text-amber-400"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="min-w-0 flex-1">
                    {fileSyncStatus!.stalePaths.length} 个文件已被移除，但证据表中仍有引用
                  </span>
                  <span className="mt-0.5 shrink-0 text-muted-foreground">
                    {stalePathsExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  </span>
                </Button>

                {stalePathsExpanded ? (
                  <div className="mt-3 border-t pt-3">
                    <div className="space-y-3">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 justify-start px-2 text-[11px] text-amber-700 hover:bg-amber-100 hover:text-amber-800 dark:text-amber-400 dark:hover:bg-amber-900/40 dark:hover:text-amber-300"
                        onClick={() => void handleCleanupStaleReferences()}
                        disabled={cleaningStale}
                      >
                        {cleaningStale ? "清理中..." : "一键清理"}
                      </Button>
                      <div className="space-y-1">
                        {fileSyncStatus!.stalePaths.map((filePath) => (
                          <div key={filePath} className="font-mono text-xs leading-5 text-muted-foreground">
                            {filePath}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : null}
              </section>
            ) : null}

            <section className="rounded-2xl border bg-card p-6 shadow-sm">
              <div className="space-y-4">
                <div>
                  <h1 className="text-3xl font-semibold tracking-tight">证据表匹配结果</h1>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">
                    按组复核匹配结果，补齐占位条目，并将可用材料绑定到对应证据行。
                  </p>
                </div>
                <div className="divide-y rounded-xl bg-muted/30 px-4">
                  {sidebarInfoItems.map((item) => (
                    <div key={item.label} className="flex items-center justify-between gap-4 py-3 text-sm">
                      <span className="text-muted-foreground">{item.label}</span>
                      <span className="min-w-0 text-right font-medium text-foreground">{item.value}</span>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </div>

          <div className="min-w-0 space-y-6">
            {activeTab === "table" ? (
              <div className="space-y-6">
                <div className="rounded-2xl border bg-card px-5 py-4 text-sm text-muted-foreground shadow-sm">
                  编号、名称、日期、来源支持内联编辑；内容和页码点击对应格子弹出对话框编辑；文件绑定通过左侧文件列表完成；⚠ 为待补充占位行。
                </div>
                {book.groups.map((group) => renderGroupTable(group))}
              </div>
            ) : (
              <div className="rounded-2xl border bg-card p-6 shadow-sm">
                {matchReport ? (
                  <MarkdownContent content={matchReport} />
                ) : (
                  <div className="text-sm text-muted-foreground">还没有匹配报告。</div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <EvidenceEntryEditDialog
        open={editingEntry !== null}
        onOpenChange={(open) => {
          if (!open) setEditingEntry(null)
        }}
        entry={editingEntryLive}
        onSave={handleSaveDetail}
      />
    </TooltipProvider>
  )
}
