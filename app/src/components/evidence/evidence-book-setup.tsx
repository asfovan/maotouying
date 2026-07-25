import { useMemo, useState } from "react"
import {
  AlertTriangle,
  BookOpenCheck,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  FileSearch,
  Info,
  Pencil,
  Plus,
  RefreshCw,
  ScanSearch,
  Trash2,
} from "lucide-react"
import { EvidenceActionIconButton } from "@/components/evidence/evidence-action-icon-button"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { TooltipProvider } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { useEvidenceBookStore } from "@/stores/evidence-book-store"
import type { EvidenceBook, EvidenceGroup, ProofItem } from "@/types/evidence"

interface EvidenceBookSetupProps {
  book: EvidenceBook
  canStartMatching: boolean
  canMutate: boolean
  mutationDisabledReason?: string
  onEditMeta: () => void
  onStartGroupMatching: (group: EvidenceGroup) => void
  onCreateGroup: () => void
  onEditGroup: (group: EvidenceGroup) => void
  onDeleteGroup: (group: EvidenceGroup) => void
  onCreateProofItem: (group: EvidenceGroup) => void
  onEditProofItem: (group: EvidenceGroup, item: ProofItem) => void
  onDeleteProofItem: (group: EvidenceGroup, item: ProofItem) => void
}

interface EvidenceBookSetupActionsProps {
  canStartMatching: boolean
  canMutate: boolean
  mutationDisabledReason?: string
  totalProofItems: number
  onStartOcr: () => void
  onCreateGroup: () => void
  onStartMatching: () => void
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
  canMutate,
  mutationDisabledReason,
  onEditMeta,
  onStartGroupMatching,
  onCreateGroup,
  onEditGroup,
  onDeleteGroup,
  onCreateProofItem,
  onEditProofItem,
  onDeleteProofItem,
}: EvidenceBookSetupProps) {
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [noticesOpen, setNoticesOpen] = useState(true)
  const fileSyncStatus = useEvidenceBookStore((state) => state.fileSyncStatus)
  const ocrStatus = useEvidenceBookStore((state) => state.ocrStatus)

  const totalProofItems = useMemo(
    () => book.groups.reduce((sum, group) => sum + group.proofItems.length, 0),
    [book.groups],
  )
  const totalEntries = useMemo(
    () => book.groups.reduce((sum, group) => sum + group.tableEntries.length, 0),
    [book.groups],
  )
  const overviewStats = [
    { label: "证据组", value: book.groups.length, hint: "按证明对象组织" },
    { label: "证明条目", value: totalProofItems, hint: "待逐条匹配" },
    { label: "证据表条目", value: totalEntries, hint: "已生成结果" },
  ]
  const hasStalePaths = (fileSyncStatus?.stalePaths.length ?? 0) > 0
  const hasUntrackedFiles = (fileSyncStatus?.untrackedFiles.length ?? 0) > 0
  const hasOcrWarning = ocrStatus.totalFiles > 0 && ocrStatus.uncachedFiles > 0
  const noticeCount = Number(hasOcrWarning) + Number(hasUntrackedFiles) + Number(hasStalePaths)
  const headerSummary = `${book.headerLeft || "未填写"} · ${book.headerRight || "未填写"}`

  return (
    <TooltipProvider delay={250}>
      <ScrollArea
        fadeEdges
        className="skills-reference-surface h-full min-h-0 bg-[var(--skill-canvas)] text-[var(--skill-foreground)] [--scroll-fade-color:var(--skill-canvas)]"
      >
        <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-4 px-4 py-4 sm:px-6 lg:px-8">
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="证据册概览">
            <div className="min-w-0 rounded-[18px] border border-[var(--skill-border)] bg-[#EEEEEA] px-4 py-3 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] dark:bg-[var(--skill-muted)]">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] text-[var(--skill-muted-foreground)]">页眉</p>
                  <p className="mt-1.5 truncate text-sm font-semibold">{headerSummary}</p>
                </div>
                <EvidenceActionIconButton
                  icon={Pencil}
                  label="编辑页眉"
                  onClick={onEditMeta}
                  disabled={!canMutate}
                  disabledReason={mutationDisabledReason}
                  side="bottom"
                  className="-mr-1 -mt-1 hover:bg-[#E7E4DB] dark:hover:bg-[var(--skill-muted-hover)]"
                />
              </div>
            </div>
            {overviewStats.map((item) => (
              <div
                key={item.label}
                className="min-w-0 rounded-[18px] border border-[var(--skill-border)] bg-[#EEEEEA] px-4 py-3 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] dark:bg-[var(--skill-muted)]"
              >
                <div className="flex items-end justify-between gap-3">
                  <div>
                    <p className="text-[11px] text-[var(--skill-muted-foreground)]">{item.label}</p>
                    <p className="mt-1 text-xl font-semibold tabular-nums">{item.value}</p>
                  </div>
                  <span className="pb-0.5 text-[10px] text-[var(--skill-muted-foreground)]">{item.hint}</span>
                </div>
              </div>
            ))}
          </section>

          {noticeCount > 0 ? (
            <Collapsible
              open={noticesOpen}
              onOpenChange={setNoticesOpen}
              className="rounded-[16px] border border-[#E4DDD1] bg-[#F2EEE6] p-1 dark:border-[var(--skill-border)] dark:bg-[var(--skill-muted)]"
            >
              <CollapsibleTrigger className="flex h-9 w-full items-center gap-2 rounded-xl px-2.5 text-left text-[var(--skill-muted-foreground)] transition-colors hover:text-[var(--skill-foreground)]">
                {hasOcrWarning || hasStalePaths ? (
                  <AlertTriangle className="size-3.5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                ) : (
                  <Info className="size-3.5 shrink-0" aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--skill-foreground)]">材料提示</span>
                <span className="text-[10px] tabular-nums">{noticeCount}</span>
                <ChevronDown className={cn("size-3.5 shrink-0 transition-transform", noticesOpen && "rotate-180")} aria-hidden="true" />
              </CollapsibleTrigger>

              <CollapsibleContent>
                <div className="space-y-1 px-1 pb-1 pt-0.5">
                  {hasOcrWarning ? (
                    <div className="flex items-start gap-2 rounded-lg px-2 py-2 text-xs leading-5 text-[var(--skill-muted-foreground)]">
                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                      <p>还有 {ocrStatus.uncachedFiles} 个文件未完成 OCR 缓存（已缓存 {ocrStatus.cachedFiles}/{ocrStatus.totalFiles}）。现在生成证据表可能出现摘要缺失或匹配不全。</p>
                    </div>
                  ) : null}
                  {hasUntrackedFiles ? (
                    <div className="flex items-start gap-2 rounded-lg px-2 py-2 text-xs leading-5 text-[var(--skill-muted-foreground)]">
                      <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                      <p>{fileSyncStatus!.untrackedFiles.length} 个文件尚未被任何证据条目引用。</p>
                    </div>
                  ) : null}
                  {hasStalePaths ? (
                    <div className="flex items-start gap-2 rounded-lg px-2 py-2 text-xs leading-5 text-[var(--skill-muted-foreground)]">
                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                      <p>{fileSyncStatus!.stalePaths.length} 个文件已移除，但证据表仍保留引用。</p>
                    </div>
                  ) : null}
                </div>
              </CollapsibleContent>
            </Collapsible>
          ) : null}

          <div className="px-1">
            <div>
              <p className="text-[10px] font-semibold tracking-[0.16em] text-[var(--skill-accent)]">PROOF GROUPS</p>
              <h2 className="mt-1 text-sm font-semibold">证明对象与条目</h2>
            </div>
          </div>

          <div className="space-y-3">
            {book.groups.length > 0 ? (
              book.groups.map((group) => {
                const collapsed = collapsedGroups[group.id] === true
                const hasMatchingResults = group.tableEntries.length > 0

                return (
                  <section
                    key={group.id}
                    className="overflow-hidden rounded-[22px] border border-[var(--skill-border)] bg-[#F6F4EF] shadow-[0_1px_2px_rgb(31_38_33_/_3%)] dark:bg-[var(--skill-card)]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3.5 sm:px-5">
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
                            <h3 className="text-sm font-semibold">第 {group.groupNumber} 组</h3>
                            <Badge variant="muted" size="xs">{group.proofItems.length} 条</Badge>
                          </div>
                          <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-[var(--skill-muted-foreground)]">
                            {group.proves || "未填写证明对象"}
                          </p>
                        </div>
                      </Button>

                      <div className="flex shrink-0 items-center gap-1">
                        <EvidenceActionIconButton
                          icon={Pencil}
                          label="编辑证据组"
                          onClick={() => onEditGroup(group)}
                          disabled={!canMutate}
                          disabledReason={mutationDisabledReason}
                        />
                        <EvidenceActionIconButton
                          icon={hasMatchingResults ? RefreshCw : FileSearch}
                          label={hasMatchingResults ? "重新匹配本组" : "匹配本组"}
                          onClick={() => onStartGroupMatching(group)}
                          disabled={!canMutate || !canStartMatching || group.proofItems.length === 0}
                          disabledReason={!canMutate ? mutationDisabledReason : undefined}
                        />
                        <EvidenceActionIconButton
                          icon={Plus}
                          label="新增证明条目"
                          onClick={() => onCreateProofItem(group)}
                          disabled={!canMutate}
                          disabledReason={mutationDisabledReason}
                        />
                        <EvidenceActionIconButton
                          icon={Trash2}
                          label="删除证据组"
                          variant="destructive"
                          onClick={() => onDeleteGroup(group)}
                          disabled={!canMutate}
                          disabledReason={mutationDisabledReason}
                        />
                      </div>
                    </div>

                    {!collapsed ? (
                      <div className="border-t border-[var(--skill-border)] px-3 py-3 sm:px-4">
                        {group.proofItems.length > 0 ? (
                          <div className="grid gap-2 lg:grid-cols-2">
                            {group.proofItems.map((item) => (
                              <article
                                key={item.id}
                                className="min-w-0 rounded-[16px] bg-[#F2EEE6] px-3.5 py-3 transition-colors hover:bg-[#E7E4DB] dark:bg-[var(--skill-muted)] dark:hover:bg-[var(--skill-muted-hover)]"
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="text-xs font-semibold tabular-nums">{group.groupNumber}.{item.sequence}</span>
                                      <Badge
                                        variant={getStatusVariant(item.status)}
                                        size="xs"
                                        className="bg-[#E7E4DB] dark:bg-[var(--skill-muted-hover)]"
                                      >
                                        {getStatusLabel(item.status)}
                                      </Badge>
                                    </div>
                                    <p className="mt-1.5 whitespace-pre-wrap text-xs leading-5">{item.content}</p>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-1">
                                    <EvidenceActionIconButton
                                      icon={Pencil}
                                      label="编辑证明条目"
                                      onClick={() => onEditProofItem(group, item)}
                                      disabled={!canMutate}
                                      disabledReason={mutationDisabledReason}
                                    />
                                    <EvidenceActionIconButton
                                      icon={Trash2}
                                      label="删除证明条目"
                                      variant="destructive"
                                      onClick={() => onDeleteProofItem(group, item)}
                                      disabled={!canMutate}
                                      disabledReason={mutationDisabledReason}
                                    />
                                  </div>
                                </div>
                              </article>
                            ))}
                          </div>
                        ) : (
                          <div className="rounded-[16px] border border-dashed border-[var(--skill-border-strong)] bg-[#F2EEE6] px-4 py-7 text-center dark:bg-[var(--skill-muted)]">
                            <p className="text-xs text-[var(--skill-muted-foreground)]">该组还没有证明条目。</p>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="mt-3 h-7 rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] px-3 text-xs shadow-none"
                              onClick={() => onCreateProofItem(group)}
                              disabled={!canMutate}
                              tooltip={!canMutate ? mutationDisabledReason : undefined}
                            >
                              <Plus className="size-3.5" aria-hidden="true" />
                              新增条目
                            </Button>
                          </div>
                        )}
                      </div>
                    ) : null}
                  </section>
                )
              })
            ) : (
              <div className="rounded-[22px] border border-dashed border-[var(--skill-border-strong)] bg-[#F2EEE6] px-6 py-10 text-center dark:bg-[var(--skill-muted)]">
                <BookOpenCheck className="mx-auto size-6 text-[var(--skill-muted-foreground)]" aria-hidden="true" />
                <h3 className="mt-3 text-sm font-semibold">还没有证据组</h3>
                <p className="mt-1 text-xs leading-5 text-[var(--skill-muted-foreground)]">先按证明对象创建分组，再逐条录入待证明事实。</p>
                <Button
                  type="button"
                  size="sm"
                  className="mt-4 rounded-full bg-[var(--skill-accent)] px-4 text-xs text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
                  onClick={onCreateGroup}
                  disabled={!canMutate}
                  tooltip={!canMutate ? mutationDisabledReason : undefined}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  创建第一个证据组
                </Button>
              </div>
            )}
          </div>

          <footer className="px-1 pb-2 text-[11px] leading-5 text-[var(--skill-muted-foreground)]">
            文件从左侧 evidence/ 目录导入；证据组、证明条目和已生成证据表仍保存为原有案件数据格式。
          </footer>
        </div>
      </ScrollArea>
    </TooltipProvider>
  )
}

export function EvidenceBookSetupActions({
  canStartMatching,
  canMutate,
  mutationDisabledReason,
  totalProofItems,
  onStartOcr,
  onCreateGroup,
  onStartMatching,
}: EvidenceBookSetupActionsProps) {
  const [guideOpen, setGuideOpen] = useState(false)

  return (
    <TooltipProvider delay={250}>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
        <Dialog open={guideOpen} onOpenChange={setGuideOpen}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => setGuideOpen(true)}
            aria-label="使用说明"
            tooltip="使用说明"
            tooltipSide="bottom"
            className="rounded-full border-transparent bg-transparent text-[var(--skill-muted-foreground)] shadow-none hover:bg-[var(--skill-muted)] hover:text-[var(--skill-foreground)]"
          >
            <CircleHelp className="size-3.5" aria-hidden="true" />
          </Button>
          <EvidenceGuideDialog />
        </Dialog>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onStartOcr}
          aria-label="OCR 预处理"
          tooltip="OCR 预处理"
          tooltipSide="bottom"
          className="rounded-full border-transparent bg-transparent text-[var(--skill-muted-foreground)] shadow-none hover:bg-[var(--skill-muted)] hover:text-[var(--skill-foreground)]"
        >
          <ScanSearch className="size-3.5" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 rounded-full border-[var(--skill-border)] bg-transparent px-3 text-xs shadow-none hover:bg-[var(--skill-muted)]"
          onClick={onCreateGroup}
          disabled={!canMutate}
          tooltip={!canMutate ? mutationDisabledReason : undefined}
          tooltipSide="bottom"
        >
          <Plus className="size-3.5" aria-hidden="true" />
          新增证据组
        </Button>
        <Button
          type="button"
          size="sm"
          className="h-8 rounded-full bg-[var(--skill-accent)] px-4 text-xs text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
          onClick={onStartMatching}
          disabled={!canMutate || !canStartMatching || totalProofItems === 0}
          tooltip={!canMutate ? mutationDisabledReason : undefined}
          tooltipSide="bottom"
        >
          <FileSearch className="size-3.5" aria-hidden="true" />
          生成证据表
        </Button>
      </div>
    </TooltipProvider>
  )
}

function EvidenceGuideDialog() {
  return (
    <DialogContent size="md" className="skills-reference-surface gap-0 bg-[#F6F4EF] p-0 text-[var(--skill-foreground)] dark:bg-[var(--skill-card)]">
      <DialogHeader className="border-b border-[var(--skill-border)] px-5 py-4 pr-12">
        <DialogTitle>证据册使用说明</DialogTitle>
        <DialogDescription className="text-xs leading-5 text-[var(--skill-muted-foreground)]">
          按顺序准备材料和录入条目，可提高匹配准确度并减少后续装册调整。
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="p-5">
        <ol className="space-y-3 text-xs leading-5">
          <li className="rounded-[16px] bg-[#F2EEE6] p-3.5 dark:bg-[var(--skill-muted)]">
            <span className="font-semibold">1. 先整理原始材料</span>
            <p className="mt-1 text-[var(--skill-muted-foreground)]">将文件导入 <code>evidence/</code>，同一主题建议使用连续、一致的文件名。</p>
          </li>
          <li className="rounded-[16px] bg-[#F2EEE6] p-3.5 dark:bg-[var(--skill-muted)]">
            <span className="font-semibold">2. 再录入证明结构</span>
            <p className="mt-1 text-[var(--skill-muted-foreground)]">按证明对象创建证据组，每条证明条目只表达一个清晰的待证明事实。</p>
          </li>
          <li className="rounded-[16px] bg-[#F2EEE6] p-3.5 dark:bg-[var(--skill-muted)]">
            <span className="font-semibold">3. OCR 后生成证据表</span>
            <p className="mt-1 text-[var(--skill-muted-foreground)]">多页 PDF 可直接处理；完成 OCR 缓存后再匹配，可减少摘要缺失与漏配。</p>
          </li>
        </ol>
      </DialogBody>
    </DialogContent>
  )
}
