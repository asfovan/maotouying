import { useEffect, useMemo, useState } from "react"
import { ChevronDown, ChevronRight, FilePen, NotebookPen, RefreshCw } from "lucide-react"
import { EvidenceActionIconButton } from "@/components/evidence/evidence-action-icon-button"
import { MarkdownContent } from "@/components/markdown/markdown-content"
import { Button } from "@/components/ui/button"
import { TooltipProvider } from "@/components/ui/tooltip"
import { formatEvidenceReference, formatEvidenceReferences, stripEvidenceFileNames } from "@/lib/evidence-display"
import { cn } from "@/lib/utils"
import type { EvidenceBook, EvidenceGroup, EvidenceTableEntry } from "@/types/evidence"

interface EntryDraft {
  name: string
  datesText: string
  content: string
  filePathsText: string
  pageNumbers: string
}

interface EvidenceBookResultsProps {
  book: EvidenceBook
  matchReport: string | null
  onUpdateEntry: (
    groupId: string,
    entryId: string,
    patch: Partial<Omit<EvidenceTableEntry, "id" | "proofItemId" | "number">>,
  ) => Promise<void>
  onExport: (target: "drafts" | "notes") => Promise<void>
  onRerunMatching: () => void
  onRerunGroupMatching: (group: EvidenceGroup) => void
}

type ResultsTab = "table" | "report"

function createEntryDraft(entry: EvidenceTableEntry): EntryDraft {
  return {
    name: entry.name,
    datesText: entry.dates.join("、"),
    content: entry.content,
    filePathsText: entry.filePaths.map(formatEvidenceReference).join("\n"),
    pageNumbers: entry.pageNumbers ?? "",
  }
}

function splitTextList(value: string) {
  return value
    .split(/[\n,，、]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

export function EvidenceBookResults({
  book,
  matchReport,
  onUpdateEntry,
  onExport,
  onRerunMatching,
  onRerunGroupMatching,
}: EvidenceBookResultsProps) {
  const [activeTab, setActiveTab] = useState<ResultsTab>("table")
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [entryDrafts, setEntryDrafts] = useState<Record<string, EntryDraft>>({})
  const [savingEntryId, setSavingEntryId] = useState<string | null>(null)
  const [exportingTarget, setExportingTarget] = useState<"drafts" | "notes" | null>(null)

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

  async function handleSavePlaceholder(groupId: string, entry: EvidenceTableEntry) {
    const draft = entryDrafts[entry.id] ?? createEntryDraft(entry)
    const filePaths = splitTextList(draft.filePathsText)
    const nextIsPlaceholder = !(draft.name.trim() && draft.content.trim() && filePaths.length > 0)

    setSavingEntryId(entry.id)
    try {
      await onUpdateEntry(groupId, entry.id, {
        name: draft.name,
        dates: splitTextList(draft.datesText),
        content: draft.content,
        filePaths,
        pageNumbers: draft.pageNumbers,
        isPlaceholder: nextIsPlaceholder,
      })
    } finally {
      setSavingEntryId(null)
    }
  }

  async function handleSavePageNumbers(groupId: string, entry: EvidenceTableEntry) {
    const draft = entryDrafts[entry.id]
    if (!draft || draft.pageNumbers === (entry.pageNumbers ?? "")) {
      return
    }

    await onUpdateEntry(groupId, entry.id, {
      pageNumbers: draft.pageNumbers,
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
                  <th className="px-4 py-3">编号</th>
                  <th className="px-4 py-3">证据名称</th>
                  <th className="px-4 py-3">日期</th>
                  <th className="px-4 py-3">内容及证明对象</th>
                  <th className="px-4 py-3">页码</th>
                </tr>
              </thead>
              <tbody>
                {group.tableEntries.map((entry) => {
                  const draft = entryDrafts[entry.id] ?? createEntryDraft(entry)

                  return (
                    <tr
                      key={entry.id}
                      className={cn(
                        "border-t align-top",
                        entry.isPlaceholder && "bg-orange-50/60 dark:bg-orange-950/10",
                      )}
                    >
                      <td className="px-4 py-3 font-medium text-foreground">{entry.number}</td>
                      <td className="px-4 py-3">
                        {entry.isPlaceholder ? (
                          <input
                            value={draft.name}
                            onChange={(event) =>
                              setEntryDrafts((current) => ({
                                ...current,
                                [entry.id]: { ...draft, name: event.target.value },
                              }))
                            }
                            className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none"
                            placeholder="待补充证据名称"
                          />
                        ) : (
                          <div className="space-y-2">
                            <div className="font-medium text-foreground">{entry.name}</div>
                            <div className="font-mono text-xs text-muted-foreground">
                              {entry.filePaths.length > 0 ? formatEvidenceReferences(entry.filePaths) : "未绑定文件"}
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {entry.isPlaceholder ? (
                          <input
                            value={draft.datesText}
                            onChange={(event) =>
                              setEntryDrafts((current) => ({
                                ...current,
                                [entry.id]: { ...draft, datesText: event.target.value },
                              }))
                            }
                            className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none"
                            placeholder="多个日期可用顿号分隔"
                          />
                        ) : (
                          <div className="text-muted-foreground">
                            {entry.dates.length > 0 ? entry.dates.join("、") : "—"}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {entry.isPlaceholder ? (
                          <div className="space-y-3">
                            <textarea
                              value={draft.content}
                              onChange={(event) =>
                                setEntryDrafts((current) => ({
                                  ...current,
                                  [entry.id]: { ...draft, content: event.target.value },
                                }))
                              }
                              rows={4}
                              className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none"
                              placeholder="补充内容摘要或证明对象"
                            />
                            <textarea
                              value={draft.filePathsText}
                              onChange={(event) =>
                                setEntryDrafts((current) => ({
                                  ...current,
                                  [entry.id]: { ...draft, filePathsText: event.target.value },
                                }))
                              }
                              rows={3}
                              className="w-full rounded-lg border border-input bg-background px-3 py-2 font-mono text-xs outline-none"
                              placeholder={"匹配文件路径，多个文件可换行输入\n如：商品房买卖合同.pdf（无需填写 evidence/ 前缀）"}
                            />
                            <div className="flex justify-end">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => void handleSavePlaceholder(group.id, entry)}
                                disabled={savingEntryId === entry.id}
                              >
                                <RefreshCw className="h-4 w-4" />
                                {savingEntryId === entry.id ? "保存中..." : "保存占位行"}
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <div className="whitespace-pre-wrap leading-6 text-foreground">
                            {stripEvidenceFileNames(entry.content, entry.filePaths)}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <input
                          value={draft.pageNumbers}
                          onChange={(event) =>
                            setEntryDrafts((current) => ({
                              ...current,
                              [entry.id]: { ...draft, pageNumbers: event.target.value },
                            }))
                          }
                          onBlur={() => void handleSavePageNumbers(group.id, entry)}
                          className="w-24 rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none"
                          placeholder="页码"
                        />
                      </td>
                    </tr>
                  )
                })}

                {group.tableEntries.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-sm text-muted-foreground">
                      该组尚未生成证据表条目。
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
                页码列支持内联编辑；占位行会高亮显示，可手工补齐证据名称、摘要和匹配文件路径。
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
    </TooltipProvider>
  )
}
