import { useMemo, useState } from "react"
import { AlertTriangle, ChevronDown, ChevronRight, FileSearch, Info, Pencil, Plus, ScanSearch, Trash2 } from "lucide-react"
import { EvidenceActionIconButton } from "@/components/evidence/evidence-action-icon-button"
import { Button } from "@/components/ui/button"
import { TooltipProvider } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { useEvidenceBookStore } from "@/stores/evidence-book-store"
import type { EvidenceBook, EvidenceGroup, ProofItem } from "@/types/evidence"

interface EvidenceBookSetupProps {
  book: EvidenceBook
  canStartMatching: boolean
  onEditMeta: () => void
  onStartOcr: () => void
  onStartMatching: () => void
  onStartGroupMatching: (group: EvidenceGroup) => void
  onCreateGroup: () => void
  onEditGroup: (group: EvidenceGroup) => void
  onDeleteGroup: (group: EvidenceGroup) => void
  onCreateProofItem: (group: EvidenceGroup) => void
  onEditProofItem: (group: EvidenceGroup, item: ProofItem) => void
  onDeleteProofItem: (group: EvidenceGroup, item: ProofItem) => void
}

function getStatusLabel(status: ProofItem["status"]) {
  switch (status) {
    case "processing":
      return "处理中"
    case "matched":
      return "已匹配"
    case "unmatched":
      return "待补充"
    case "error":
      return "错误"
    default:
      return "待处理"
  }
}

function getStatusClassName(status: ProofItem["status"]) {
  switch (status) {
    case "matched":
      return "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
    case "processing":
      return "bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
    case "unmatched":
      return "bg-orange-100 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300"
    case "error":
      return "bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300"
    default:
      return "bg-muted text-muted-foreground"
  }
}

export function EvidenceBookSetup({
  book,
  canStartMatching,
  onEditMeta,
  onStartOcr,
  onStartMatching,
  onStartGroupMatching,
  onCreateGroup,
  onEditGroup,
  onDeleteGroup,
  onCreateProofItem,
  onEditProofItem,
  onDeleteProofItem,
}: EvidenceBookSetupProps) {
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [cleaningStale, setCleaningStale] = useState(false)
  const casePath = useEvidenceBookStore((state) => state.casePath)
  const fileSyncStatus = useEvidenceBookStore((state) => state.fileSyncStatus)
  const cleanupStaleReferences = useEvidenceBookStore((state) => state.cleanupStaleReferences)

  const totalProofItems = useMemo(
    () => book.groups.reduce((sum, group) => sum + group.proofItems.length, 0),
    [book.groups],
  )
  const totalEntries = useMemo(
    () => book.groups.reduce((sum, group) => sum + group.tableEntries.length, 0),
    [book.groups],
  )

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

  return (
    <TooltipProvider delayDuration={250}>
      <div className="h-full overflow-y-auto p-8">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
          <div className="rounded-2xl border bg-card p-6 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-3">
                <div>
                  <h1 className="text-3xl font-semibold tracking-tight">证据册</h1>
                  <p className="mt-1 text-sm text-muted-foreground">
                    先在 `evidence/` 中放好原始材料，再录入证明对象和证明条目，系统会逐条生成证据表。
                  </p>
                </div>
                <div className="flex flex-wrap gap-3 text-sm text-muted-foreground">
                  <span>证据组 {book.groups.length}</span>
                  <span>证明条目 {totalProofItems}</span>
                  <span>证据表条目 {totalEntries}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" onClick={onEditMeta}>
                  <Pencil className="h-4 w-4" />
                  编辑元信息
                </Button>
                <Button type="button" variant="outline" onClick={onCreateGroup}>
                  <Plus className="h-4 w-4" />
                  新增证据组
                </Button>
                <Button type="button" variant="outline" onClick={onStartOcr}>
                  <ScanSearch className="h-4 w-4" />
                  OCR 预处理
                </Button>
                <Button type="button" onClick={onStartMatching} disabled={!canStartMatching || totalProofItems === 0}>
                  <FileSearch className="h-4 w-4" />
                  生成证据表
                </Button>
              </div>
            </div>

            <div className="mt-6 grid gap-4 rounded-2xl bg-muted/30 p-4 md:grid-cols-3">
              <div>
                <div className="text-xs text-muted-foreground">案号</div>
                <div className="mt-1 min-h-6 font-medium text-foreground">{book.caseNumber || "未填写"}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">再审申请人</div>
                <div className="mt-1 min-h-6 font-medium text-foreground">{book.petitioner || "未填写"}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">提交日期</div>
                <div className="mt-1 min-h-6 font-medium text-foreground">{book.submissionDate || "未填写"}</div>
              </div>
            </div>
          </div>

          <div className="space-y-4">
            {(fileSyncStatus?.stalePaths.length ?? 0) > 0 && (
              <div className="flex items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-xs text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-400">
                <div className="flex min-w-0 items-center gap-1.5">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  <span>
                    {fileSyncStatus!.stalePaths.length} 个文件已被移除，但证据表中仍有引用
                  </span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-[11px] text-amber-700 hover:bg-amber-100 hover:text-amber-800 dark:text-amber-400 dark:hover:bg-amber-900/40 dark:hover:text-amber-300"
                  onClick={() => void handleCleanupStaleReferences()}
                  disabled={cleaningStale}
                >
                  {cleaningStale ? "清理中..." : "一键清理"}
                </Button>
              </div>
            )}
            {(fileSyncStatus?.untrackedFiles.length ?? 0) > 0 && (
              <div className="flex items-center gap-1.5 px-2 py-1 text-xs text-muted-foreground">
                <Info className="h-3 w-3 shrink-0" />
                <span>
                  {fileSyncStatus!.untrackedFiles.length} 个文件尚未被任何证据条目引用
                </span>
              </div>
            )}
            {book.groups.map((group) => {
              const collapsed = collapsedGroups[group.id] === true

              return (
                <section key={group.id} className="rounded-2xl border bg-card shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b px-5 py-4">
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedGroups((current) => ({
                          ...current,
                          [group.id]: !collapsed,
                        }))
                      }
                      className="flex min-w-0 items-start gap-3 text-left"
                    >
                      <span className="mt-0.5 text-muted-foreground">
                        {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </span>
                      <div className="space-y-1">
                        <div className="font-semibold text-foreground">第 {group.groupNumber} 组</div>
                        <div className="text-sm leading-6 text-muted-foreground">
                          {group.proves || "未填写证明对象"}
                        </div>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      <EvidenceActionIconButton
                        icon={Pencil}
                        label="编辑证据组"
                        onClick={() => onEditGroup(group)}
                      />
                      <EvidenceActionIconButton
                        icon={FileSearch}
                        label="重新匹配本组"
                        onClick={() => onStartGroupMatching(group)}
                        disabled={!canStartMatching || group.proofItems.length === 0}
                      />
                      <EvidenceActionIconButton
                        icon={Plus}
                        label="新增证明条目"
                        onClick={() => onCreateProofItem(group)}
                      />
                      <EvidenceActionIconButton
                        icon={Trash2}
                        label="删除证据组"
                        variant="destructive"
                        onClick={() => onDeleteGroup(group)}
                      />
                    </div>
                  </div>

                  {!collapsed && (
                    <div className="space-y-3 p-5">
                      {group.proofItems.length > 0 ? (
                        group.proofItems.map((item) => (
                          <div
                            key={item.id}
                            className="rounded-xl border bg-muted/15 px-4 py-4"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="min-w-0 flex-1 space-y-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-medium text-foreground">
                                    {group.groupNumber}.{item.sequence}
                                  </span>
                                  <span
                                    className={cn(
                                      "rounded-full px-2 py-1 text-xs font-medium",
                                      getStatusClassName(item.status),
                                    )}
                                  >
                                    {getStatusLabel(item.status)}
                                  </span>
                                </div>
                                <p className="whitespace-pre-wrap text-sm leading-6 text-foreground">{item.content}</p>
                              </div>

                              <div className="flex shrink-0 items-center gap-1">
                                <EvidenceActionIconButton
                                  icon={Pencil}
                                  label="编辑证明条目"
                                  onClick={() => onEditProofItem(group, item)}
                                />
                                <EvidenceActionIconButton
                                  icon={Trash2}
                                  label="删除证明条目"
                                  variant="destructive"
                                  onClick={() => onDeleteProofItem(group, item)}
                                />
                              </div>
                            </div>
                          </div>
                        ))
                      ) : (
                        <div className="rounded-xl border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
                          该组还没有证明条目。
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )
            })}
          </div>
        </div>
      </div>
    </TooltipProvider>
  )
}
