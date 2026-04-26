import { useMemo, useState } from "react"
import { AlertTriangle, ChevronDown, ChevronRight, CircleHelp, FileSearch, Info, Pencil, Plus, ScanSearch, Trash2 } from "lucide-react"
import { EvidenceActionIconButton } from "@/components/evidence/evidence-action-icon-button"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { TooltipProvider } from "@/components/ui/tooltip"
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

function getStatusVariant(status: ProofItem["status"]) {
  switch (status) {
    case "matched":
      return "success"
    case "processing":
      return "warning"
    case "unmatched":
      return "pending"
    case "error":
      return "destructive"
    default:
      return "muted"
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
  const [guideOpen, setGuideOpen] = useState(false)
  const casePath = useEvidenceBookStore((state) => state.casePath)
  const fileSyncStatus = useEvidenceBookStore((state) => state.fileSyncStatus)
  const ocrStatus = useEvidenceBookStore((state) => state.ocrStatus)
  const cleanupStaleReferences = useEvidenceBookStore((state) => state.cleanupStaleReferences)

  const totalProofItems = useMemo(
    () => book.groups.reduce((sum, group) => sum + group.proofItems.length, 0),
    [book.groups],
  )
  const totalEntries = useMemo(
    () => book.groups.reduce((sum, group) => sum + group.tableEntries.length, 0),
    [book.groups],
  )
  const overviewStats = [
    { label: "证据组", value: book.groups.length },
    { label: "证明条目", value: totalProofItems },
    { label: "证据表条目", value: totalEntries },
  ]
  const metaItems = [
    { label: "页眉（左）", value: book.headerLeft || "未填写" },
    { label: "页眉（右）", value: book.headerRight || "未填写" },
  ]
  const sidebarInfoItems = [...overviewStats, ...metaItems]
  const hasStalePaths = (fileSyncStatus?.stalePaths.length ?? 0) > 0
  const hasUntrackedFiles = (fileSyncStatus?.untrackedFiles.length ?? 0) > 0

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
        <div className="grid w-full gap-6 xl:grid-cols-[18rem_minmax(0,1fr)]">
          <div className="space-y-6 self-start xl:sticky xl:top-8">
            <section className="rounded-2xl border bg-card p-4 shadow-sm">
              <div className="grid grid-cols-2 gap-3">
                <Button type="button" size="sm" variant="outline" className="justify-start" onClick={onEditMeta}>
                  <Pencil className="h-4 w-4" />
                  编辑元信息
                </Button>
                <Button type="button" size="sm" variant="outline" className="justify-start" onClick={onCreateGroup}>
                  <Plus className="h-4 w-4" />
                  新增证据组
                </Button>
                <Button type="button" size="sm" variant="outline" className="justify-start" onClick={onStartOcr}>
                  <ScanSearch className="h-4 w-4" />
                  OCR 预处理
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="justify-start"
                  onClick={onStartMatching}
                  disabled={!canStartMatching || totalProofItems === 0}
                >
                  <FileSearch className="h-4 w-4" />
                  生成证据表
                </Button>
              </div>

              {ocrStatus.totalFiles > 0 && ocrStatus.uncachedFiles > 0 ? (
                <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-400">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <div className="space-y-1 text-xs leading-5">
                      <div className="font-medium">
                        还有 {ocrStatus.uncachedFiles} 个文件未完成 OCR 缓存
                      </div>
                      <div>
                        当前仅缓存了 {ocrStatus.cachedFiles}/{ocrStatus.totalFiles} 个文件。若现在直接生成证据表，系统只能基于已缓存文本匹配，可能出现摘要缺失、匹配不全或漏掉证据文件。
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}

              {hasUntrackedFiles || hasStalePaths ? (
                <div className="mt-4 space-y-3 text-sm">
                  {hasUntrackedFiles ? (
                    <div className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
                      <Info className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{fileSyncStatus!.untrackedFiles.length} 个文件尚未被任何证据条目引用</span>
                    </div>
                  ) : null}
                  {hasStalePaths ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-400">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <div className="space-y-2">
                          <div>{fileSyncStatus!.stalePaths.length} 个文件已被移除，但证据表中仍有引用</div>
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
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>

            <section className="rounded-2xl border bg-card p-6 shadow-sm">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <h1 className="text-3xl font-semibold tracking-tight">证据册</h1>
                  <Dialog open={guideOpen} onOpenChange={setGuideOpen}>
                    <DialogTrigger
                      render={
                        <Button type="button" size="sm" variant="outline" className="shrink-0 justify-start" />
                      }
                    >
                      <CircleHelp className="h-4 w-4" />
                      使用说明
                    </DialogTrigger>
                    <DialogContent className="sm:max-w-lg">
                      <DialogHeader>
                        <DialogTitle>证据册使用说明</DialogTitle>
                        <DialogDescription>
                          按下面顺序准备材料和录入条目，生成的证据表会更准确，也更方便后续装册。
                        </DialogDescription>
                      </DialogHeader>
                      <ol className="space-y-4 text-sm leading-6 text-foreground">
                        <li>
                          <span className="font-medium">1. 流程顺序。</span>
                          <div className="mt-2 space-y-1 text-muted-foreground">
                            <div>1.1 先把原始材料放入 <code>evidence/</code> 目录。</div>
                            <div>1.2 新增证据组，并填写该组的证明对象。</div>
                            <div>1.3 按待证明事实逐条新增证明条目。</div>
                            <div>1.4 点击“生成证据表”，系统会按证明条目逐条匹配并生成结果。</div>
                          </div>
                        </li>
                        <li>
                          <span className="font-medium">2. 导入前先统一文件命名。</span>
                          <div className="mt-1 text-muted-foreground">
                            同一组或同一主题的材料，建议使用连续且一致的名称，例如 <code>备案证明1</code>、<code>备案证明2</code>，便于自动匹配和人工复核。
                          </div>
                        </li>
                        <li>
                          <span className="font-medium">3. 多页 PDF 可直接导入。</span>
                          <div className="mt-1 text-muted-foreground">
                            支持包含多页内容的 PDF 文件，系统会自动分页处理，无需提前拆分。
                          </div>
                        </li>
                      </ol>
                    </DialogContent>
                  </Dialog>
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
            <div className="space-y-4">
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
                                    <Badge variant={getStatusVariant(item.status)} size="md">
                                      {getStatusLabel(item.status)}
                                    </Badge>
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
      </div>
    </TooltipProvider>
  )
}
