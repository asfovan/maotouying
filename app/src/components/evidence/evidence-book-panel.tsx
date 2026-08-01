import { useEffect, useRef, useState } from "react"
import { TriangleAlert } from "lucide-react"
import { EvidenceOcrModeDialog } from "@/components/evidence/evidence-ocr-mode-dialog"
import { EvidenceBookProgress } from "@/components/evidence/evidence-book-progress"
import { EvidenceBookPages } from "@/components/evidence/evidence-book-pages"
import {
  EvidenceBookResults,
  EvidenceBookResultsActions,
  type EvidenceBookResultsView,
} from "@/components/evidence/evidence-book-results"
import { EvidenceBookSetup, EvidenceBookSetupActions } from "@/components/evidence/evidence-book-setup"
import { EvidenceBookCatalog } from "@/components/evidence/evidence-book-catalog"
import { EvidenceWorkflowBar } from "@/components/evidence/evidence-workflow-bar"
import { EvidenceGroupDialog } from "@/components/evidence/evidence-group-dialog"
import { EvidenceMetaDialog } from "@/components/evidence/evidence-meta-dialog"
import { EvidenceProofItemDialog } from "@/components/evidence/evidence-proof-item-dialog"
import { EvidenceFileDrawer } from "@/components/evidence/evidence-file-drawer"
import { WorkflowAccessNotice } from "@/components/workflows/workflow-access-notice"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { EvidenceCatalogTarget } from "@/lib/evidence-catalog"
import { isLikelySettingsErrorMessage } from "@/lib/evidence-processing-errors"
import { useWorkflowActionDecision } from "@/lib/workflow-authorization"
import { useAppStore } from "@/stores/app-store"
import { type OcrProcessingMode, useEvidenceBookStore } from "@/stores/evidence-book-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import type { EvidenceGroup, EvidenceTableEntry, ProofItem } from "@/types/evidence"

interface GroupDialogState {
  open: boolean
  initialValue?: EvidenceGroup
}

interface ProofItemDialogState {
  open: boolean
  group?: EvidenceGroup
  initialValue?: ProofItem
}

interface OcrModeStats {
  totalFiles: number
  incrementalFiles: number
}

type EvidenceTableFocusTarget = EvidenceCatalogTarget & { requestId: number }

type DeleteTarget =
  | { kind: "group"; group: EvidenceGroup }
  | { kind: "proof"; group: EvidenceGroup; item: ProofItem }
  | null

interface EvidenceBookPanelProps {
  evidenceFilesCollapsed: boolean
  evidenceFilesSidebarId: string
  onToggleEvidenceFiles: () => void
}

export function EvidenceBookPanel({
  evidenceFilesCollapsed,
  evidenceFilesSidebarId,
  onToggleEvidenceFiles,
}: EvidenceBookPanelProps) {
  const mutateDecision = useWorkflowActionDecision("evidence_book", "mutate")
  const canMutate = mutateDecision.allowed
  const mutationDisabledReason = canMutate
    ? undefined
    : `${mutateDecision.message} ${mutateDecision.hint}`
  const currentCase = useAppStore((state) => state.currentCase)
  const setActiveView = useAppStore((state) => state.setActiveView)
  const setSettingsSection = useAppStore((state) => state.setSettingsSection)

  const casePath = useEvidenceBookStore((state) => state.casePath)
  const phase = useEvidenceBookStore((state) => state.phase)
  const activeTab = useEvidenceBookStore((state) => state.activeTab)
  const book = useEvidenceBookStore((state) => state.book)
  const fileSyncStatus = useEvidenceBookStore((state) => state.fileSyncStatus)
  const ocrStatus = useEvidenceBookStore((state) => state.ocrStatus)
  const ocrProgress = useEvidenceBookStore((state) => state.ocrProgress)
  const matchProgress = useEvidenceBookStore((state) => state.matchProgress)
  const matchLog = useEvidenceBookStore((state) => state.matchLog)
  const matchStartTime = useEvidenceBookStore((state) => state.matchStartTime)
  const matchReport = useEvidenceBookStore((state) => state.matchReport)
  const error = useEvidenceBookStore((state) => state.error)
  const loadBook = useEvidenceBookStore((state) => state.loadBook)
  const checkFileSync = useEvidenceBookStore((state) => state.checkFileSync)
  const saveMeta = useEvidenceBookStore((state) => state.saveMeta)
  const saveGroup = useEvidenceBookStore((state) => state.saveGroup)
  const removeGroup = useEvidenceBookStore((state) => state.removeGroup)
  const saveProofItem = useEvidenceBookStore((state) => state.saveProofItem)
  const removeProofItem = useEvidenceBookStore((state) => state.removeProofItem)
  const updateTableEntry = useEvidenceBookStore((state) => state.updateTableEntry)
  const addTableEntry = useEvidenceBookStore((state) => state.addTableEntry)
  const removeTableEntry = useEvidenceBookStore((state) => state.removeTableEntry)
  const startOcr = useEvidenceBookStore((state) => state.startOcr)
  const startMatching = useEvidenceBookStore((state) => state.startMatching)
  const retryLastAction = useEvidenceBookStore((state) => state.retryLastAction)
  const lastProcessing = useEvidenceBookStore((state) => state.lastProcessing)
  const cancelProcessing = useEvidenceBookStore((state) => state.cancelProcessing)
  const refreshOcrStatus = useEvidenceBookStore((state) => state.refreshOcrStatus)
  const exportEvidenceTable = useEvidenceBookStore((state) => state.exportEvidenceTable)
  const resetForNewCase = useEvidenceBookStore((state) => state.resetForNewCase)
  const setActiveTab = useEvidenceBookStore((state) => state.setActiveTab)
  const setBindingTargetEntry = useEvidenceBookStore((state) => state.setBindingTargetEntry)

  const [metaDialogOpen, setMetaDialogOpen] = useState(false)
  const [groupDialogState, setGroupDialogState] = useState<GroupDialogState>({ open: false })
  const [proofItemDialogState, setProofItemDialogState] = useState<ProofItemDialogState>({ open: false })
  const [ocrModeDialogOpen, setOcrModeDialogOpen] = useState(false)
  const [ocrModeStats, setOcrModeStats] = useState<OcrModeStats>({ totalFiles: 0, incrementalFiles: 0 })
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget>(null)
  const [deleting, setDeleting] = useState(false)
  const pendingTableMutationsRef = useRef(new Set<Promise<unknown>>())
  const [resultsView, setResultsView] = useState<EvidenceBookResultsView>("table")
  const [viewActionsPortal, setViewActionsPortal] = useState<HTMLDivElement | null>(null)
  const [tableFocusTarget, setTableFocusTarget] = useState<EvidenceTableFocusTarget | null>(null)

  useEffect(() => {
    if (canMutate) {
      return
    }
    setMetaDialogOpen(false)
    setGroupDialogState({ open: false })
    setProofItemDialogState({ open: false })
    setDeleteTarget(null)
    setBindingTargetEntry(null)
  }, [canMutate, setBindingTargetEntry])

  useEffect(() => {
    setTableFocusTarget(null)
  }, [currentCase?.path])

  useEffect(() => {
    if (!currentCase) {
      return
    }

    if (casePath !== currentCase.path) {
      resetForNewCase(currentCase.path)
      void loadBook(currentCase.path)
      return
    }

    if (!book) {
      void loadBook(currentCase.path)
    }
  }, [book, casePath, currentCase, loadBook, resetForNewCase])

  useEffect(() => {
    if (!currentCase) {
      return
    }

    const refresh = () => {
      void checkFileSync(currentCase.path)
      void refreshOcrStatus(currentCase.path)
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        refresh()
      }
    }

    refresh()
    window.addEventListener("focus", refresh)
    document.addEventListener("visibilitychange", handleVisibilityChange)

    return () => {
      window.removeEventListener("focus", refresh)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
    }
  }, [checkFileSync, currentCase, refreshOcrStatus])

  if (!currentCase || !book) {
    return null
  }

  const activeCasePath = currentCase.path
  const hasOcrArtifacts = ocrStatus.cachedFiles > 0
  const isOcrComplete = ocrStatus.totalFiles > 0 && ocrStatus.uncachedFiles === 0
  const canStartMatching = isOcrComplete
  const hasResults = book.groups.some((group) => group.tableEntries.length > 0) || Boolean(matchReport)
  const canUsePages = hasResults
  const totalEvidenceFiles = Math.max(fileSyncStatus?.totalFiles ?? 0, ocrStatus.totalFiles)
  const totalProofItems = book.groups.reduce((sum, group) => sum + group.proofItems.length, 0)
  const shouldOpenSettingsFromError = isLikelySettingsErrorMessage(error)

  function trackTableMutation<T>(operation: Promise<T>) {
    pendingTableMutationsRef.current.add(operation)
    void operation.then(
      () => pendingTableMutationsRef.current.delete(operation),
      () => pendingTableMutationsRef.current.delete(operation),
    )
    return operation
  }

  async function syncOcrStats() {
    const nextStatus = await refreshOcrStatus(activeCasePath)
    const nextStats = {
      totalFiles: nextStatus.totalFiles,
      incrementalFiles: nextStatus.uncachedFiles,
    }
    setOcrModeStats(nextStats)
    return nextStats
  }

  async function handleSaveMeta(value: { headerLeft?: string; headerRight?: string }) {
    try {
      await saveMeta(activeCasePath, value)
      showToast("证据册元信息已保存", "success")
    } catch (error) {
      showErrorToast(error)
    }
  }

  async function handleSaveGroup(value: { id?: string; groupNumber: number; proves: string }) {
    try {
      await saveGroup(activeCasePath, value)
      showToast(value.id ? "证据组已更新" : "证据组已新增", "success")
    } catch (error) {
      showErrorToast(error)
    }
  }

  async function handleSaveProofItem(group: EvidenceGroup, value: { id?: string; sequence: number; content: string }) {
    try {
      await saveProofItem(activeCasePath, group.id, value)
      showToast(value.id ? "证明条目已更新" : "证明条目已新增", "success")
    } catch (error) {
      showErrorToast(error)
    }
  }

  function handleDeleteGroup(group: EvidenceGroup) {
    setDeleteTarget({ kind: "group", group })
  }

  function handleDeleteProofItem(group: EvidenceGroup, item: ProofItem) {
    setDeleteTarget({ kind: "proof", group, item })
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) {
      return
    }

    setDeleting(true)
    try {
      if (deleteTarget.kind === "group") {
        await removeGroup(activeCasePath, deleteTarget.group.id)
        showToast("证据组已删除", "success")
      } else {
        await removeProofItem(activeCasePath, deleteTarget.group.id, deleteTarget.item.id)
        showToast("证明条目已删除", "success")
      }
      setDeleteTarget(null)
    } catch (error) {
      showErrorToast(error)
    } finally {
      setDeleting(false)
    }
  }

  async function handleOpenOcrModeDialog() {
    await checkFileSync(activeCasePath)
    const stats = await syncOcrStats()
    if (stats.totalFiles === 0) {
      showToast("请先在 evidence/ 目录中放入证据文件", "error")
      return
    }

    setOcrModeStats(stats)
    setOcrModeDialogOpen(true)
  }

  async function handleStartOcr(mode: OcrProcessingMode) {
    const stats = await syncOcrStats()
    if (stats.totalFiles === 0) {
      showToast("请先在 evidence/ 目录中放入证据文件", "error")
      setOcrModeDialogOpen(false)
      return
    }
    if (mode === "incremental" && stats.incrementalFiles === 0) {
      showToast("当前没有待处理的新文件，如需重跑请选择全量处理", "info")
      setOcrModeStats(stats)
      return
    }

    setOcrModeDialogOpen(false)

    try {
      await startOcr(activeCasePath, { mode })
      if (useEvidenceBookStore.getState().phase === "ocr_done") {
        showToast("OCR 预处理已完成", "success")
      }
    } catch (error) {
      showErrorToast(error)
    }
  }

  async function handleStartMatching(force = false) {
    if (!canStartMatching) {
      if (ocrStatus.totalFiles > 0 && ocrStatus.uncachedFiles > 0) {
        showToast(
          `请先完成 OCR 预处理，当前还有 ${ocrStatus.uncachedFiles} 个文件未缓存文本。`,
          "error",
        )
      } else {
        showToast("请先完成 OCR 预处理", "error")
      }
      return
    }
    if (totalProofItems === 0) {
      showToast("请先添加证据组和证明条目", "error")
      return
    }

    try {
      await startMatching(activeCasePath, { force })
      if (useEvidenceBookStore.getState().phase === "reviewing") {
        showToast(force ? "证据表已重新匹配" : "证据表已生成", "success")
      }
    } catch (error) {
      showErrorToast(error)
    }
  }

  function handleOpenPagesTab() {
    if (!canUsePages) {
      showToast("请先生成证据表，再进行装册", "info")
      return
    }

    setActiveTab("pages")
  }

  function handleOpenCatalogTab() {
    if (!hasResults) {
      showToast("请先生成证据表，再查看目录", "info")
      return
    }

    setActiveTab("catalog")
  }

  function handleResolveCatalogBlocker(target: EvidenceCatalogTarget) {
    setResultsView("table")
    setTableFocusTarget((current) => ({
      ...target,
      requestId: (current?.requestId ?? 0) + 1,
    }))
    setActiveTab("table")
  }

  async function handleStartGroupMatching(group: EvidenceGroup) {
    const hasMatchingResults = group.tableEntries.length > 0

    try {
      await startMatching(activeCasePath, { groupId: group.id, force: true })
      if (useEvidenceBookStore.getState().phase === "reviewing") {
        showToast(`第 ${group.groupNumber} 组${hasMatchingResults ? "已重新匹配" : "已匹配"}`, "success")
      }
    } catch (error) {
      showErrorToast(error)
    }
  }

  async function handleRetryLastAction() {
    try {
      await retryLastAction()
    } catch (error) {
      showErrorToast(error, { operation: "证据匹配" })
    }
  }

  async function handleUpdateEntry(
    groupId: string,
    entryId: string,
    patch: Partial<Omit<EvidenceTableEntry, "id" | "proofItemId">>,
  ) {
    try {
      await trackTableMutation(updateTableEntry(activeCasePath, groupId, entryId, patch))
      showToast("证据表条目已更新", "success")
    } catch (error) {
      showErrorToast(error)
      throw error
    }
  }

  async function handleAddEntry(groupId: string, afterEntryId: string) {
    try {
      await trackTableMutation(addTableEntry(activeCasePath, groupId, afterEntryId))
    } catch (error) {
      showErrorToast(error)
    }
  }

  async function handleRemoveEntry(groupId: string, entryId: string) {
    try {
      await trackTableMutation(removeTableEntry(activeCasePath, groupId, entryId))
      showToast("条目已删除", "success")
    } catch (error) {
      showErrorToast(error)
    }
  }

  async function handleExport(target: "drafts" | "notes") {
    await Promise.allSettled([...pendingTableMutationsRef.current])
    const savedPath = await exportEvidenceTable(activeCasePath, target)
    if (savedPath) {
      showToast(`证据表已导出到 ${savedPath}`, "success")
    }
  }

  return (
    <>
      <div className="skills-reference-surface flex h-full min-h-0 flex-col overflow-hidden bg-[var(--skill-canvas)] text-[var(--skill-foreground)]">
        <EvidenceWorkflowBar
          totalEvidenceFiles={totalEvidenceFiles}
          cachedOcrFiles={ocrStatus.cachedFiles}
          hasAnyOcrData={hasOcrArtifacts}
          isOcrComplete={isOcrComplete}
          totalGroups={book.groups.length}
          totalProofItems={totalProofItems}
          hasResults={hasResults}
          phase={phase}
          ocrProgress={{ done: ocrProgress.done, total: ocrProgress.total }}
          matchProgress={{ done: matchProgress.done, total: matchProgress.total }}
          uncachedOcrFiles={ocrStatus.uncachedFiles}
          evidenceFilesCollapsed={evidenceFilesCollapsed}
          evidenceFilesSidebarId={evidenceFilesSidebarId}
          onToggleEvidenceFiles={onToggleEvidenceFiles}
        />

        <WorkflowAccessNotice decision={mutateDecision} />

        {phase === "ocr_processing" ? (
          <div className="min-h-0 flex-1">
            <EvidenceBookProgress
              type="ocr"
              done={ocrProgress.done}
              total={ocrProgress.total}
              current={ocrProgress.currentFile}
              detail={ocrProgress.detail}
              onCancel={cancelProcessing}
            />
          </div>
        ) : phase === "matching" ? (
          <div className="min-h-0 flex-1">
            <EvidenceBookProgress
              type="matching"
              done={matchProgress.done}
              total={matchProgress.total}
              current={matchProgress.currentLabel}
              matchLog={matchLog}
              startTime={matchStartTime}
              onCancel={cancelProcessing}
            />
          </div>
        ) : phase === "error" ? (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6">
            <section className="w-full max-w-xl rounded-[22px] border border-destructive/25 bg-[var(--skill-card)] p-5 shadow-[0_1px_2px_rgb(31_38_33_/_3%)]">
              <div className="flex items-start gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
                  <TriangleAlert className="size-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold">证据册处理失败</h2>
                  <p className="mt-1 break-words text-xs leading-5 text-[var(--skill-muted-foreground)]">{error || "发生未知错误。"}</p>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-[var(--skill-border)] pt-4">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] shadow-none"
                  onClick={() => {
                    if (shouldOpenSettingsFromError) {
                      setSettingsSection("llm")
                      setActiveView("settings")
                      return
                    }

                    void loadBook(currentCase.path)
                  }}
                >
                  {shouldOpenSettingsFromError ? "打开 LLM 设置" : "返回证据组"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="rounded-full bg-[var(--skill-accent)] px-4 text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
                  onClick={() => void handleRetryLastAction()}
                  disabled={lastProcessing === "matching" && !canMutate}
                  tooltip={lastProcessing === "matching" && !canMutate
                    ? mutationDisabledReason
                    : "重试上一次处理"}
                >
                  重试
                </Button>
              </div>
            </section>
          </div>
        ) : (
          <>
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--skill-border)] px-4 py-2 sm:px-6">
              <Tabs
                value={activeTab}
                className="min-w-0 gap-0"
                onValueChange={(value) => {
                  if (value === "book" || value === "table") {
                    setActiveTab(value)
                  } else if (value === "catalog") {
                    handleOpenCatalogTab()
                  } else if (value === "pages") {
                    handleOpenPagesTab()
                  }
                }}
              >
                <TabsList className="relative h-8 rounded-full bg-[var(--skill-muted)] p-0.5" aria-label="证据册工作区">
                  <TabsIndicator className="rounded-full bg-[var(--skill-card)] shadow-[0_1px_3px_rgb(31_38_33_/_10%)]" />
                  <EvidenceTab value="book">证据组</EvidenceTab>
                  <EvidenceTab value="table">证据表</EvidenceTab>
                  <EvidenceTab value="catalog" disabled={!hasResults}>目录</EvidenceTab>
                  <EvidenceTab value="pages" disabled={!canUsePages}>装册</EvidenceTab>
                </TabsList>
              </Tabs>
              {activeTab === "book" ? (
                <EvidenceBookSetupActions
                  canStartMatching={canStartMatching}
                  canMutate={canMutate}
                  mutationDisabledReason={mutationDisabledReason}
                  totalProofItems={totalProofItems}
                  onStartOcr={() => void handleOpenOcrModeDialog()}
                  onCreateGroup={() => setGroupDialogState({ open: true })}
                  onStartMatching={() => void handleStartMatching()}
                />
              ) : null}
              {activeTab === "table" && hasResults ? (
                <EvidenceBookResultsActions
                  activeView={resultsView}
                  canMutate={canMutate}
                  mutationDisabledReason={mutationDisabledReason}
                  onActiveViewChange={setResultsView}
                  onExport={handleExport}
                  onRerunMatching={() => void handleStartMatching(true)}
                />
              ) : null}
              {activeTab === "catalog" || activeTab === "pages" ? (
                <div ref={setViewActionsPortal} className="ml-auto" />
              ) : null}
            </div>

            <div className="min-h-0 min-w-0 flex-1 overflow-hidden bg-[var(--skill-canvas)]">
              {activeTab === "book" ? (
                <EvidenceBookSetup
                  book={book}
                  canStartMatching={canStartMatching}
                  canMutate={canMutate}
                  mutationDisabledReason={mutationDisabledReason}
                  onEditMeta={() => setMetaDialogOpen(true)}
                  onStartGroupMatching={(group) => void handleStartGroupMatching(group)}
                  onCreateGroup={() => setGroupDialogState({ open: true })}
                  onEditGroup={(group) => setGroupDialogState({ open: true, initialValue: group })}
                  onDeleteGroup={handleDeleteGroup}
                  onCreateProofItem={(group) => setProofItemDialogState({ open: true, group })}
                  onEditProofItem={(group, item) => setProofItemDialogState({ open: true, group, initialValue: item })}
                  onDeleteProofItem={handleDeleteProofItem}
                />
              ) : activeTab === "table" ? (
                hasResults ? (
                  <EvidenceBookResults
                    book={book}
                    canMutate={canMutate}
                    mutationDisabledReason={mutationDisabledReason}
                    matchReport={matchReport}
                    activeView={resultsView}
                    focusTarget={tableFocusTarget}
                    onUpdateEntry={(groupId, entryId, patch) => handleUpdateEntry(groupId, entryId, patch)}
                    onAddEntry={(groupId, afterEntryId) => handleAddEntry(groupId, afterEntryId)}
                    onRemoveEntry={(groupId, entryId) => handleRemoveEntry(groupId, entryId)}
                    onRerunGroupMatching={(group) => void handleStartGroupMatching(group)}
                    onStartFileBinding={() => {
                      if (evidenceFilesCollapsed) {
                        onToggleEvidenceFiles()
                      }
                    }}
                  />
                ) : (
                  <EvidenceUnavailableState
                    title="还没有证据表结果"
                    description="先完成 OCR 和证明条目录入，再生成证据表。"
                    onOpenBook={() => setActiveTab("book")}
                  />
                )
              ) : activeTab === "catalog" ? (
                hasResults ? (
                  <EvidenceBookCatalog
                    book={book}
                    casePath={activeCasePath}
                    actionsPortal={viewActionsPortal}
                    onResolveBlocker={handleResolveCatalogBlocker}
                  />
                ) : (
                  <EvidenceUnavailableState
                    title="还没有目录可预览"
                    description="请先生成证据表，目录会基于证据条目和正文页码生成。"
                    onOpenBook={() => setActiveTab("book")}
                  />
                )
              ) : activeTab === "pages" ? (
                canUsePages ? (
                  <EvidenceBookPages
                    book={book}
                    casePath={activeCasePath}
                    actionsPortal={viewActionsPortal}
                    canMutateOrder={canMutate}
                    mutationDisabledReason={mutationDisabledReason}
                  />
                ) : (
                  <EvidenceUnavailableState
                    title="还不能进行装册"
                    description="请先生成证据表；装册顺序和自动页码计算依赖证据文件绑定。"
                    onOpenBook={() => setActiveTab("book")}
                  />
                )
              ) : (
                <EvidenceUnavailableState
                  title="还没有证据表结果"
                  description="先完成 OCR 和证明条目录入，再生成证据表。"
                  onOpenBook={() => setActiveTab("book")}
                />
              )}
            </div>
          </>
        )}
      </div>

      <EvidenceFileDrawer />

      <AlertDialog
        open={deleteTarget !== null && canMutate}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeleteTarget(null)
        }}
      >
        <AlertDialogContent size="sm" className="skills-reference-surface bg-[var(--skill-card)] text-[var(--skill-foreground)]">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {deleteTarget?.kind === "group" ? `删除第 ${deleteTarget.group.groupNumber} 组？` : "删除证明条目？"}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-xs leading-5 text-[var(--skill-muted-foreground)]">
              {deleteTarget?.kind === "group"
                ? "该组的全部证明条目和已生成表格条目会一并删除，此操作无法撤销。"
                : deleteTarget?.kind === "proof"
                  ? `将删除 ${deleteTarget.group.groupNumber}.${deleteTarget.item.sequence} 证明条目，此操作无法撤销。`
                  : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="border-[var(--skill-border)] bg-[var(--skill-muted)]">
            <AlertDialogCancel className="rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] px-4 shadow-none" disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction className="rounded-full px-4 shadow-none" disabled={deleting} onClick={() => void handleConfirmDelete()}>
              {deleting ? "删除中..." : "确认删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <EvidenceMetaDialog
        open={metaDialogOpen && canMutate}
        onOpenChange={setMetaDialogOpen}
        initialValue={book}
        onSave={handleSaveMeta}
      />

      <EvidenceOcrModeDialog
        open={ocrModeDialogOpen}
        onOpenChange={setOcrModeDialogOpen}
        totalFiles={ocrModeStats.totalFiles}
        incrementalFiles={ocrModeStats.incrementalFiles}
        onSelect={(mode) => void handleStartOcr(mode)}
      />

      <EvidenceGroupDialog
        open={groupDialogState.open && canMutate}
        onOpenChange={(open) => setGroupDialogState((current) => ({ ...current, open }))}
        groupNumber={groupDialogState.initialValue?.groupNumber ?? book.groups.length + 1}
        initialValue={groupDialogState.initialValue}
        onSave={handleSaveGroup}
      />

      <EvidenceProofItemDialog
        open={proofItemDialogState.open && canMutate}
        onOpenChange={(open) => setProofItemDialogState((current) => ({ ...current, open }))}
        groupNumber={proofItemDialogState.group?.groupNumber ?? 1}
        sequence={
          proofItemDialogState.initialValue?.sequence ??
          ((proofItemDialogState.group?.proofItems.length ?? 0) + 1)
        }
        initialValue={proofItemDialogState.initialValue}
        onSave={(value) =>
          proofItemDialogState.group
            ? handleSaveProofItem(proofItemDialogState.group, value)
            : Promise.resolve()
        }
      />
    </>
  )
}

function EvidenceTab({
  value,
  disabled = false,
  children,
}: {
  value: string
  disabled?: boolean
  children: React.ReactNode
}) {
  return (
    <TabsTrigger
      value={value}
      disabled={disabled}
      className="z-10 h-7 flex-none rounded-full px-3 text-xs text-[var(--skill-muted-foreground)] data-active:bg-transparent data-active:text-[var(--skill-foreground)] data-active:shadow-none"
    >
      {children}
    </TabsTrigger>
  )
}

function EvidenceUnavailableState({
  title,
  description,
  onOpenBook,
}: {
  title: string
  description: string
  onOpenBook: () => void
}) {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="w-full max-w-md rounded-[22px] border border-dashed border-[var(--skill-border-strong)] bg-[#F2EEE6] px-8 py-10 text-center dark:bg-[var(--skill-muted)]">
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="mt-2 text-xs leading-5 text-[var(--skill-muted-foreground)]">{description}</p>
        <Button
          type="button"
          size="sm"
          className="mt-5 rounded-full bg-[var(--skill-accent)] px-4 text-xs text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
          onClick={onOpenBook}
        >
          打开证据组
        </Button>
      </div>
    </div>
  )
}
