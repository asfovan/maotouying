import { useEffect, useRef, useState } from "react"
import { X } from "lucide-react"
import { listDirectory, readFile } from "@/commands/fs"
import { EvidenceOcrModeDialog } from "@/components/evidence/evidence-ocr-mode-dialog"
import { EvidenceBookProgress } from "@/components/evidence/evidence-book-progress"
import { EvidenceBookPages } from "@/components/evidence/evidence-book-pages"
import { EvidenceBookResults } from "@/components/evidence/evidence-book-results"
import { EvidenceBookSetup } from "@/components/evidence/evidence-book-setup"
import { EvidenceBookCatalog } from "@/components/evidence/evidence-book-catalog"
import { EvidenceWorkflowBar } from "@/components/evidence/evidence-workflow-bar"
import { EvidenceGroupDialog } from "@/components/evidence/evidence-group-dialog"
import { EvidenceMetaDialog } from "@/components/evidence/evidence-meta-dialog"
import { EvidenceProofItemDialog } from "@/components/evidence/evidence-proof-item-dialog"
import { FilePreview } from "@/components/editor/file-preview"
import { Button } from "@/components/ui/button"
import { isEvidenceSourcePath } from "@/lib/evidence-pagination"
import { isLikelySettingsErrorMessage } from "@/lib/evidence-processing-errors"
import { cn } from "@/lib/utils"
import { isTextReadable, getFileCategory } from "@/lib/file-types"
import { joinPath, getFileName } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { type OcrProcessingMode, useEvidenceBookStore } from "@/stores/evidence-book-store"
import { showToast } from "@/stores/toast-store"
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

async function getOcrModeStats(casePath: string): Promise<OcrModeStats> {
  const [evidenceEntries, ocrEntries] = await Promise.all([
    listDirectory(joinPath(casePath, "evidence")).catch(
      () => [] as Awaited<ReturnType<typeof listDirectory>>,
    ),
    listDirectory(joinPath(casePath, ".zhenguo/ocr")).catch(
      () => [] as Awaited<ReturnType<typeof listDirectory>>,
    ),
  ])

  const evidenceFiles = evidenceEntries.filter((entry) => !entry.is_dir && isEvidenceSourcePath(entry.path))
  const existingOcrNames = new Set(
    ocrEntries
      .filter((entry) => !entry.is_dir && entry.name.endsWith(".txt"))
      .map((entry) => entry.name),
  )

  return {
    totalFiles: evidenceFiles.length,
    incrementalFiles: evidenceFiles.filter((file) => !existingOcrNames.has(`${file.name}.txt`)).length,
  }
}

export function EvidenceBookPanel() {
  const currentCase = useAppStore((state) => state.currentCase)
  const setActiveView = useAppStore((state) => state.setActiveView)
  const setSettingsSection = useAppStore((state) => state.setSettingsSection)

  const casePath = useEvidenceBookStore((state) => state.casePath)
  const phase = useEvidenceBookStore((state) => state.phase)
  const activeTab = useEvidenceBookStore((state) => state.activeTab)
  const previewFile = useEvidenceBookStore((state) => state.previewFile)
  const book = useEvidenceBookStore((state) => state.book)
  const fileSyncStatus = useEvidenceBookStore((state) => state.fileSyncStatus)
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
  const cancelProcessing = useEvidenceBookStore((state) => state.cancelProcessing)
  const exportEvidenceTable = useEvidenceBookStore((state) => state.exportEvidenceTable)
  const resetForNewCase = useEvidenceBookStore((state) => state.resetForNewCase)
  const setActiveTab = useEvidenceBookStore((state) => state.setActiveTab)
  const setPreviewFile = useEvidenceBookStore((state) => state.setPreviewFile)

  const [metaDialogOpen, setMetaDialogOpen] = useState(false)
  const [groupDialogState, setGroupDialogState] = useState<GroupDialogState>({ open: false })
  const [proofItemDialogState, setProofItemDialogState] = useState<ProofItemDialogState>({ open: false })
  const [ocrModeDialogOpen, setOcrModeDialogOpen] = useState(false)
  const [ocrModeStats, setOcrModeStats] = useState<OcrModeStats>({ totalFiles: 0, incrementalFiles: 0 })
  const [hasOcrArtifacts, setHasOcrArtifacts] = useState(false)
  const [previewContent, setPreviewContent] = useState<string>("")
  const [previewWidth, setPreviewWidth] = useState(460)
  const layoutRef = useRef<HTMLDivElement>(null)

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
      setHasOcrArtifacts(false)
      return
    }

    let cancelled = false

    async function checkOcrArtifacts() {
      try {
        const entries = await listDirectory(joinPath(currentCase.path, ".zhenguo/ocr"))
        if (!cancelled) {
          setHasOcrArtifacts(entries.some((entry) => !entry.is_dir && entry.name.endsWith(".txt")))
        }
      } catch {
        if (!cancelled) {
          setHasOcrArtifacts(false)
        }
      }
    }

    void checkOcrArtifacts()

    return () => {
      cancelled = true
    }
  }, [currentCase, phase, book])

  useEffect(() => {
    if (!currentCase) {
      return
    }

    const refresh = () => void checkFileSync(currentCase.path)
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
  }, [checkFileSync, currentCase])

  useEffect(() => {
    if (!previewFile) {
      setPreviewContent("")
      return
    }

    let cancelled = false

    const category = getFileCategory(previewFile)
    if (!isTextReadable(category)) {
      setPreviewContent("")
      return
    }

    readFile(previewFile)
      .then((content) => {
        if (!cancelled) {
          setPreviewContent(content)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPreviewContent("")
        }
      })

    return () => {
      cancelled = true
    }
  }, [previewFile])

  if (!currentCase || !book) {
    return null
  }

  const canStartMatching = phase === "ocr_done" || hasOcrArtifacts
  const hasResults = book.groups.some((group) => group.tableEntries.length > 0) || Boolean(matchReport)
  const canUsePages = hasResults
  const totalEvidenceFiles = fileSyncStatus?.totalFiles ?? 0
  const totalProofItems = book.groups.reduce((sum, group) => sum + group.proofItems.length, 0)
  const shouldOpenSettingsFromError = isLikelySettingsErrorMessage(error)

  async function handleSaveMeta(value: { petitioner?: string; caseNumber?: string; submissionDate?: string }) {
    try {
      await saveMeta(currentCase.path, value)
      showToast("证据册元信息已保存", "success")
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error")
    }
  }

  async function handleSaveGroup(value: { id?: string; groupNumber: number; proves: string }) {
    try {
      await saveGroup(currentCase.path, value)
      showToast(value.id ? "证据组已更新" : "证据组已新增", "success")
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error")
    }
  }

  async function handleSaveProofItem(group: EvidenceGroup, value: { id?: string; sequence: number; content: string }) {
    try {
      await saveProofItem(currentCase.path, group.id, value)
      showToast(value.id ? "证明条目已更新" : "证明条目已新增", "success")
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error")
    }
  }

  async function handleDeleteGroup(group: EvidenceGroup) {
    if (!window.confirm(`确认删除第 ${group.groupNumber} 组及其全部证明条目吗？`)) {
      return
    }

    try {
      await removeGroup(currentCase.path, group.id)
      showToast("证据组已删除", "success")
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error")
    }
  }

  async function handleDeleteProofItem(group: EvidenceGroup, item: ProofItem) {
    if (!window.confirm(`确认删除 ${group.groupNumber}.${item.sequence} 证明条目吗？`)) {
      return
    }

    try {
      await removeProofItem(currentCase.path, group.id, item.id)
      showToast("证明条目已删除", "success")
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error")
    }
  }

  async function handleOpenOcrModeDialog() {
    await checkFileSync(currentCase.path)
    const stats = await getOcrModeStats(currentCase.path)
    if (stats.totalFiles === 0) {
      showToast("请先在 evidence/ 目录中放入证据文件", "error")
      return
    }

    setOcrModeStats(stats)
    setOcrModeDialogOpen(true)
  }

  async function handleStartOcr(mode: OcrProcessingMode) {
    const stats = await getOcrModeStats(currentCase.path)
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
      await startOcr(currentCase.path, { mode })
      if (useEvidenceBookStore.getState().phase === "ocr_done") {
        showToast("OCR 预处理已完成", "success")
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error")
    }
  }

  async function handleStartMatching() {
    if (!canStartMatching) {
      showToast("请先完成 OCR 预处理", "error")
      return
    }
    if (totalProofItems === 0) {
      showToast("请先添加证据组和证明条目", "error")
      return
    }

    try {
      await startMatching(currentCase.path)
      if (useEvidenceBookStore.getState().phase === "reviewing") {
        showToast("证据表已生成", "success")
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error")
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

  async function handleStartGroupMatching(group: EvidenceGroup) {
    try {
      await startMatching(currentCase.path, { groupId: group.id, force: true })
      if (useEvidenceBookStore.getState().phase === "reviewing") {
        showToast(`第 ${group.groupNumber} 组已重新匹配`, "success")
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error")
    }
  }

  async function handleUpdateEntry(
    groupId: string,
    entryId: string,
    patch: Partial<Omit<EvidenceTableEntry, "id" | "proofItemId">>,
  ) {
    try {
      await updateTableEntry(currentCase.path, groupId, entryId, patch)
      showToast("证据表条目已更新", "success")
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error")
      throw error
    }
  }

  async function handleAddEntry(groupId: string, afterEntryId: string) {
    try {
      await addTableEntry(currentCase.path, groupId, afterEntryId)
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error")
    }
  }

  async function handleRemoveEntry(groupId: string, entryId: string) {
    try {
      await removeTableEntry(currentCase.path, groupId, entryId)
      showToast("条目已删除", "success")
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error")
    }
  }

  async function handleExport(target: "drafts" | "notes") {
    const savedPath = await exportEvidenceTable(currentCase.path, target)
    if (savedPath) {
      showToast(`证据表已导出到 ${savedPath}`, "success")
    }
  }

  function handlePreviewResizeStart(event: React.MouseEvent<HTMLDivElement>) {
    event.preventDefault()
    document.body.style.cursor = "col-resize"
    document.body.style.userSelect = "none"

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (!layoutRef.current) {
        return
      }

      const rect = layoutRef.current.getBoundingClientRect()
      const maxWidth = Math.max(360, Math.min(820, rect.width * 0.7))
      const nextWidth = rect.right - moveEvent.clientX

      setPreviewWidth(Math.max(360, Math.min(maxWidth, nextWidth)))
    }

    const handleMouseUp = () => {
      document.body.style.cursor = ""
      document.body.style.userSelect = ""
      document.removeEventListener("mousemove", handleMouseMove)
      document.removeEventListener("mouseup", handleMouseUp)
    }

    document.addEventListener("mousemove", handleMouseMove)
    document.addEventListener("mouseup", handleMouseUp)
  }

  return (
    <>
      <div className="flex h-full min-h-0 flex-col">
        <EvidenceWorkflowBar
          totalEvidenceFiles={totalEvidenceFiles}
          hasOcrData={hasOcrArtifacts}
          totalGroups={book.groups.length}
          totalProofItems={totalProofItems}
          hasResults={hasResults}
          phase={phase}
          ocrProgress={{ done: ocrProgress.done, total: ocrProgress.total }}
          matchProgress={{ done: matchProgress.done, total: matchProgress.total }}
          onStartOcr={() => void handleOpenOcrModeDialog()}
          onStartMatching={() => void handleStartMatching()}
        />

        {phase === "ocr_processing" ? (
          <div className="min-h-0 flex-1">
            <EvidenceBookProgress
              type="ocr"
              done={ocrProgress.done}
              total={ocrProgress.total}
              current={ocrProgress.currentFile}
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
          <div className="flex min-h-0 flex-1 items-center justify-center p-8">
            <div className="w-full max-w-xl rounded-2xl border bg-card p-8 shadow-sm">
              <h2 className="text-2xl font-semibold tracking-tight">证据册处理失败</h2>
              <p className="mt-3 text-sm leading-6 text-muted-foreground">{error || "发生未知错误。"}</p>
              <div className="mt-6 flex flex-wrap gap-2">
                <Button type="button" onClick={() => void retryLastAction()}>
                  重试
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    if (shouldOpenSettingsFromError) {
                      setSettingsSection("llm")
                      setActiveView("settings")
                      return
                    }

                    void loadBook(currentCase.path)
                  }}
                >
                  {shouldOpenSettingsFromError ? "打开 LLM 设置" : "返回证据册"}
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="border-b bg-background/95 px-6 py-3 backdrop-blur">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab("book")}
                  className={cn(
                    "rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                    activeTab === "book"
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:bg-muted/80 hover:text-foreground",
                  )}
                >
                  证据册
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("table")}
                  className={cn(
                    "rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                    activeTab === "table"
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:bg-muted/80 hover:text-foreground",
                  )}
                >
                  证据表
                </button>
                <button
                  type="button"
                  onClick={handleOpenCatalogTab}
                  className={cn(
                    "rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                    activeTab === "catalog"
                      ? "bg-primary text-primary-foreground"
                      : hasResults
                        ? "bg-muted text-muted-foreground hover:bg-muted/80 hover:text-foreground"
                        : "bg-muted/70 text-muted-foreground/60",
                  )}
                >
                  目录
                </button>
                <button
                  type="button"
                  onClick={handleOpenPagesTab}
                  className={cn(
                    "rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                    activeTab === "pages"
                      ? "bg-primary text-primary-foreground"
                      : canUsePages
                        ? "bg-muted text-muted-foreground hover:bg-muted/80 hover:text-foreground"
                        : "bg-muted/70 text-muted-foreground/60",
                  )}
                >
                  装册
                </button>
              </div>
            </div>

            <div ref={layoutRef} className="flex min-h-0 flex-1 overflow-hidden">
              <div className="min-h-0 flex-1 overflow-hidden">
                {activeTab === "book" ? (
                  <EvidenceBookSetup
                    book={book}
                    canStartMatching={canStartMatching}
                    onEditMeta={() => setMetaDialogOpen(true)}
                    onStartOcr={() => void handleOpenOcrModeDialog()}
                    onStartMatching={() => void handleStartMatching()}
                    onStartGroupMatching={(group) => void handleStartGroupMatching(group)}
                    onCreateGroup={() => setGroupDialogState({ open: true })}
                    onEditGroup={(group) => setGroupDialogState({ open: true, initialValue: group })}
                    onDeleteGroup={(group) => void handleDeleteGroup(group)}
                    onCreateProofItem={(group) => setProofItemDialogState({ open: true, group })}
                    onEditProofItem={(group, item) => setProofItemDialogState({ open: true, group, initialValue: item })}
                    onDeleteProofItem={(group, item) => void handleDeleteProofItem(group, item)}
                  />
                ) : activeTab === "table" ? (
                  hasResults ? (
                    <EvidenceBookResults
                      book={book}
                      matchReport={matchReport}
                      onUpdateEntry={(groupId, entryId, patch) => handleUpdateEntry(groupId, entryId, patch)}
                      onAddEntry={(groupId, afterEntryId) => handleAddEntry(groupId, afterEntryId)}
                      onRemoveEntry={(groupId, entryId) => handleRemoveEntry(groupId, entryId)}
                      onExport={handleExport}
                      onRerunMatching={() => void handleStartMatching()}
                      onRerunGroupMatching={(group) => void handleStartGroupMatching(group)}
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center p-8">
                      <div className="w-full max-w-xl rounded-2xl border bg-card p-8 text-center shadow-sm">
                        <h2 className="text-2xl font-semibold tracking-tight">还没有证据表结果</h2>
                        <p className="mt-3 text-sm leading-6 text-muted-foreground">
                          先在“证据册”页完成 OCR 和证明条目录入，再点击“生成证据表”。
                        </p>
                        <div className="mt-6 flex justify-center">
                          <Button type="button" onClick={() => setActiveTab("book")}>
                            打开证据册
                          </Button>
                        </div>
                      </div>
                    </div>
                  )
                ) : activeTab === "catalog" ? (
                  hasResults ? (
                    <EvidenceBookCatalog book={book} casePath={currentCase.path} />
                  ) : (
                    <div className="flex h-full items-center justify-center p-8">
                      <div className="w-full max-w-xl rounded-2xl border bg-card p-8 text-center shadow-sm">
                        <h2 className="text-2xl font-semibold tracking-tight">还没有目录可预览</h2>
                        <p className="mt-3 text-sm leading-6 text-muted-foreground">
                          请先生成证据表，目录页会基于证据表条目和正文页码生成。
                        </p>
                        <div className="mt-6 flex justify-center">
                          <Button type="button" onClick={() => setActiveTab("book")}>
                            打开证据册
                          </Button>
                        </div>
                      </div>
                    </div>
                  )
                ) : activeTab === "pages" ? (
                  canUsePages ? (
                    <EvidenceBookPages book={book} casePath={currentCase.path} />
                  ) : (
                  <div className="flex h-full items-center justify-center p-8">
                    <div className="w-full max-w-xl rounded-2xl border bg-card p-8 text-center shadow-sm">
                      <h2 className="text-2xl font-semibold tracking-tight">还不能进行装册</h2>
                      <p className="mt-3 text-sm leading-6 text-muted-foreground">
                        请先生成证据表。装册顺序和页码回填都依赖证据表中的文件绑定，否则没有可写回的位置。
                      </p>
                      <div className="mt-6 flex justify-center">
                        <Button type="button" onClick={() => setActiveTab("book")}>
                          打开证据册
                        </Button>
                      </div>
                    </div>
                  </div>
                  )
                ) : (
                  <div className="flex h-full items-center justify-center p-8">
                    <div className="w-full max-w-xl rounded-2xl border bg-card p-8 text-center shadow-sm">
                      <h2 className="text-2xl font-semibold tracking-tight">还没有证据表结果</h2>
                      <p className="mt-3 text-sm leading-6 text-muted-foreground">
                        先在“证据册”页完成 OCR 和证明条目录入，再点击“生成证据表”。
                      </p>
                      <div className="mt-6 flex justify-center">
                        <Button type="button" onClick={() => setActiveTab("book")}>
                          打开证据册
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {previewFile && (
                <>
                  <div
                    className="w-1.5 shrink-0 cursor-col-resize bg-border/40 transition-colors hover:bg-primary/30 active:bg-primary/40"
                    onMouseDown={handlePreviewResizeStart}
                  />
                  <EvidencePreviewPanel
                    filePath={previewFile}
                    textContent={previewContent}
                    width={previewWidth}
                    onClose={() => setPreviewFile(null)}
                  />
                </>
              )}
            </div>
          </>
        )}
      </div>

      <EvidenceMetaDialog
        open={metaDialogOpen}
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
        open={groupDialogState.open}
        onOpenChange={(open) => setGroupDialogState((current) => ({ ...current, open }))}
        groupNumber={groupDialogState.initialValue?.groupNumber ?? book.groups.length + 1}
        initialValue={groupDialogState.initialValue}
        onSave={handleSaveGroup}
      />

      <EvidenceProofItemDialog
        open={proofItemDialogState.open}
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

function EvidencePreviewPanel({
  filePath,
  textContent,
  width,
  onClose,
}: {
  filePath: string
  textContent: string
  width: number
  onClose: () => void
}) {
  return (
    <div
      className="flex min-w-[22rem] max-w-[70%] shrink-0 flex-col bg-background"
      style={{ width }}
    >
      <div className="flex items-center justify-between border-b px-3 py-2">
        <span className="flex-1 truncate text-xs text-muted-foreground" title={filePath}>
          {getFileName(filePath)}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="ml-2 shrink-0 rounded p-1 text-muted-foreground hover:bg-accent"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="flex-1 overflow-auto">
        <FilePreview key={filePath} filePath={filePath} textContent={textContent} hideContentHeader />
      </div>
    </div>
  )
}
