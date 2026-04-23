import { useEffect, useMemo, useState } from "react"
import { ChevronDown, ChevronRight, FilePen, Minus, NotebookPen, Pencil, Plus, RefreshCw } from "lucide-react"
import { EvidenceActionIconButton } from "@/components/evidence/evidence-action-icon-button"
import { EvidenceEntryEditDialog } from "@/components/evidence/evidence-entry-edit-dialog"
import { MarkdownContent } from "@/components/markdown/markdown-content"
import { Button } from "@/components/ui/button"
import { TooltipProvider } from "@/components/ui/tooltip"
import { formatEvidenceReferences } from "@/lib/evidence-display"
import { cn } from "@/lib/utils"
import type { EvidenceBook, EvidenceGroup, EvidenceTableEntry } from "@/types/evidence"

const SOURCE_OPTIONS = ["自有", "第三方", "其他"] as const
type SourceOption = (typeof SOURCE_OPTIONS)[number]

function isSourceOption(value: string): value is SourceOption {
  return SOURCE_OPTIONS.includes(value as SourceOption)
}

interface EntryDraft {
  number: string
  name: string
  datesText: string
  pageNumbers: string
  source: string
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
    pageNumbers: entry.pageNumbers ?? "",
    source: entry.source ?? "",
  }
}

const INPUT_CLS =
  "w-full rounded border border-input bg-background px-2 py-1.5 text-sm outline-none focus:ring-1 focus:ring-ring"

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
  const [activeTab, setActiveTab] = useState<ResultsTab>("table")
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [entryDrafts, setEntryDrafts] = useState<Record<string, EntryDraft>>({})
  const [exportingTarget, setExportingTarget] = useState<"drafts" | "notes" | null>(null)
  const [editingEntry, setEditingEntry] = useState<{ groupId: string; entry: EvidenceTableEntry } | null>(null)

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

  function updateDraft(entryId: string, updates: Partial<EntryDraft>) {
    setEntryDrafts((current) => ({
      ...current,
      [entryId]: { ...(current[entryId] ?? {}), ...updates },
    }))
  }

  async function handleSaveEntry(groupId: string, entry: EvidenceTableEntry) {
    const draft = entryDrafts[entry.id] ?? createEntryDraft(entry)
    await onUpdateEntry(groupId, entry.id, {
      number: draft.number,
      name: draft.name,
      dates: draft.datesText
        .split(/[、,，]+/)
        .map((s) => s.trim())
        .filter(Boolean),
      pageNumbers: draft.pageNumbers || undefined,
      source: isSourceOption(draft.source) ? draft.source : undefined,
    })
  }

  async function handleSourceChange(groupId: string, entry: EvidenceTableEntry, value: string) {
    updateDraft(entry.id, { source: value })
    await onUpdateEntry(groupId, entry.id, {
      source: isSourceOption(value) ? value : undefined,
    })
  }

  async function handleSaveDetail(patch: { content: string; filePaths: string[] }) {
    if (!editingEntry) return
    const { groupId, entry } = editingEntry
    const currentEntry =
      book.groups.find((g) => g.id === groupId)?.tableEntries.find((e) => e.id === entry.id) ?? entry
    const nextIsPlaceholder = !(
      currentEntry.name &&
      currentEntry.name !== "待补充" &&
      patch.content.trim() &&
      patch.filePaths.length > 0
    )
    await onUpdateEntry(groupId, entry.id, {
      content: patch.content,
      filePaths: patch.filePaths,
      isPlaceholder: nextIsPlaceholder,
    })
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
            <button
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
            </button>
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
                  <th className="px-4 py-3 min-w-[200px]">内容及证明对象</th>
                  <th className="px-4 py-3 whitespace-nowrap w-24">来源</th>
                  <th className="px-4 py-3 whitespace-nowrap w-24">页码</th>
                </tr>
              </thead>
              <tbody>
                {group.tableEntries.flatMap((entry) => {
                  const draft = entryDrafts[entry.id] ?? createEntryDraft(entry)

                  return [
                    // ─── Data row ───────────────────────────────────────────
                    <tr
                      key={entry.id}
                      className={cn(
                        "border-t align-top",
                        entry.isPlaceholder && "bg-orange-50/60 dark:bg-orange-950/10",
                      )}
                    >
                      {/* 编号 */}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void onRemoveEntry(group.id, entry.id)}
                            className="shrink-0 rounded p-0.5 text-muted-foreground/50 hover:text-destructive"
                            title="删除此条目"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          {entry.isPlaceholder && (
                            <span className="shrink-0 text-orange-500" title="待补充">⚠</span>
                          )}
                          <input
                            value={draft.number}
                            onChange={(e) => updateDraft(entry.id, { number: e.target.value })}
                            onBlur={() => void handleSaveEntry(group.id, entry)}
                            className="w-14 rounded border border-transparent bg-transparent px-1 py-0.5 text-sm font-medium text-foreground outline-none focus:border-input focus:bg-background"
                          />
                        </div>
                      </td>

                      {/* 证据名称（名称 + 文件列表 + 日期） */}
                      <td className="px-4 py-3">
                        <div className="space-y-2">
                          <input
                            value={draft.name}
                            onChange={(e) => updateDraft(entry.id, { name: e.target.value })}
                            onBlur={() => void handleSaveEntry(group.id, entry)}
                            className={INPUT_CLS}
                            placeholder="证据名称"
                          />

                          {/* 文件列表 — 只读展示，点击打开编辑对话框 */}
                          <button
                            type="button"
                            onClick={() => setEditingEntry({ groupId: group.id, entry })}
                            className="group/files w-full rounded border border-transparent px-2 py-1 text-left hover:border-input hover:bg-muted/30"
                            title="点击编辑文件路径和内容"
                          >
                            {entry.filePaths.length > 0 ? (
                              <span className="font-mono text-xs text-muted-foreground">
                                {formatEvidenceReferences(entry.filePaths, "\n")}
                              </span>
                            ) : (
                              <span className="flex items-center gap-1 text-xs text-muted-foreground/60">
                                <Pencil className="h-3 w-3" />
                                添加文件路径…
                              </span>
                            )}
                          </button>

                          <input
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
                        <button
                          type="button"
                          onClick={() => setEditingEntry({ groupId: group.id, entry })}
                          className="w-full rounded border border-transparent px-2 py-1 text-left hover:border-input hover:bg-muted/30"
                          title="点击编辑内容"
                        >
                          {entry.content ? (
                            <span className="line-clamp-4 whitespace-pre-wrap text-sm leading-6 text-foreground">
                              {entry.content}
                            </span>
                          ) : (
                            <span className="flex items-center gap-1 text-xs text-muted-foreground/60">
                              <Pencil className="h-3 w-3" />
                              添加内容摘要…
                            </span>
                          )}
                        </button>
                      </td>

                      {/* 来源 */}
                      <td className="px-4 py-3">
                        <select
                          value={draft.source}
                          onChange={(e) => void handleSourceChange(group.id, entry, e.target.value)}
                          className="w-full rounded border border-input bg-background px-2 py-1.5 text-sm outline-none focus:ring-1 focus:ring-ring"
                        >
                          <option value="">—</option>
                          {SOURCE_OPTIONS.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      </td>

                      {/* 页码 */}
                      <td className="px-4 py-3">
                        <input
                          value={draft.pageNumbers}
                          onChange={(e) => updateDraft(entry.id, { pageNumbers: e.target.value })}
                          onBlur={() => void handleSaveEntry(group.id, entry)}
                          className={INPUT_CLS}
                          placeholder="页码"
                        />
                      </td>
                    </tr>,

                    // ─── Insert separator ────────────────────────────────────
                    <tr key={`ins-${entry.id}`}>
                      <td colSpan={5} className="h-4 p-0">
                        <button
                          type="button"
                          onClick={() => void onAddEntry(group.id, entry.id)}
                          className="flex h-4 w-full items-center justify-start pl-5 text-muted-foreground/50 hover:text-primary"
                          title="在此处插入新行"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </td>
                    </tr>,
                  ]
                })}

                {group.tableEntries.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-sm text-muted-foreground">
                      <div className="space-y-3">
                        <div>该组尚未生成证据表条目。</div>
                        <button
                          type="button"
                          onClick={() => void onAddEntry(group.id, "")}
                          className="inline-flex items-center gap-1 rounded border border-dashed px-3 py-1.5 text-sm text-muted-foreground hover:border-primary hover:text-primary"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          手工添加条目
                        </button>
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
    <TooltipProvider delayDuration={250}>
      <div className="h-full overflow-y-auto p-8">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
          <div className="rounded-2xl border bg-card p-6 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-2">
                <h1 className="text-3xl font-semibold tracking-tight">证据表匹配结果</h1>
                <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
                  <span>证明条目 {stats.total}</span>
                  <span>已匹配 {stats.matched}</span>
                  <span>待补充 {stats.placeholder}</span>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={onRerunMatching}>
                  <RefreshCw className="h-4 w-4" />
                  继续匹配
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleExport("drafts")}
                  disabled={exportingTarget !== null}
                >
                  <FilePen className="h-4 w-4" />
                  {exportingTarget === "drafts" ? "导出中..." : "导出到草稿"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleExport("notes")}
                  disabled={exportingTarget !== null}
                >
                  <NotebookPen className="h-4 w-4" />
                  {exportingTarget === "notes" ? "导出中..." : "导出到笔记"}
                </Button>
              </div>
            </div>

            <div className="mt-5 flex gap-2">
              <Button
                type="button"
                variant={activeTab === "table" ? "default" : "outline"}
                size="sm"
                onClick={() => setActiveTab("table")}
              >
                证据表
              </Button>
              <Button
                type="button"
                variant={activeTab === "report" ? "default" : "outline"}
                size="sm"
                onClick={() => setActiveTab("report")}
              >
                匹配报告
              </Button>
            </div>
          </div>

          {activeTab === "table" ? (
            <div className="space-y-6">
              <div className="rounded-2xl border bg-card px-5 py-4 text-sm text-muted-foreground shadow-sm">
                编号、名称、日期、来源、页码支持内联编辑；内容及文件路径点击对应格子弹出对话框编辑；⚠ 为待补充占位行。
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
