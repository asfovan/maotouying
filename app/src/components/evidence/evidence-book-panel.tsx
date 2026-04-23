import { useEffect, useState } from "react"
import { listDirectory } from "@/commands/fs"
import { EvidenceBookProgress } from "@/components/evidence/evidence-book-progress"
import { EvidenceBookResults } from "@/components/evidence/evidence-book-results"
import { EvidenceBookSetup } from "@/components/evidence/evidence-book-setup"
import { EvidenceGroupDialog } from "@/components/evidence/evidence-group-dialog"
import { EvidenceMetaDialog } from "@/components/evidence/evidence-meta-dialog"
import { EvidenceProofItemDialog } from "@/components/evidence/evidence-proof-item-dialog"
import { Button } from "@/components/ui/button"
import { joinPath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { useEvidenceBookStore } from "@/stores/evidence-book-store"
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

export function EvidenceBookPanel() {
  const currentCase = useAppStore((state) => state.currentCase)

  const casePath = useEvidenceBookStore((state) => state.casePath)
  const phase = useEvidenceBookStore((state) => state.phase)
  const book = useEvidenceBookStore((state) => state.book)
  const ocrProgress = useEvidenceBookStore((state) => state.ocrProgress)
  const matchProgress = useEvidenceBookStore((state) => state.matchProgress)
  const matchReport = useEvidenceBookStore((state) => state.matchReport)
  const error = useEvidenceBookStore((state) => state.error)
  const loadBook = useEvidenceBookStore((state) => state.loadBook)
  const saveMeta = useEvidenceBookStore((state) => state.saveMeta)
  const saveGroup = useEvidenceBookStore((state) => state.saveGroup)
  const removeGroup = useEvidenceBookStore((state) => state.removeGroup)
  const saveProofItem = useEvidenceBookStore((state) => state.saveProofItem)
  const removeProofItem = useEvidenceBookStore((state) => state.removeProofItem)
  const updateTableEntry = useEvidenceBookStore((state) => state.updateTableEntry)
  const startOcr = useEvidenceBookStore((state) => state.startOcr)
  const startMatching = useEvidenceBookStore((state) => state.startMatching)
  const retryLastAction = useEvidenceBookStore((state) => state.retryLastAction)
  const cancelProcessing = useEvidenceBookStore((state) => state.cancelProcessing)
  const exportMatchReport = useEvidenceBookStore((state) => state.exportMatchReport)
  const resetForNewCase = useEvidenceBookStore((state) => state.resetForNewCase)

  const [metaDialogOpen, setMetaDialogOpen] = useState(false)
  const [groupDialogState, setGroupDialogState] = useState<GroupDialogState>({ open: false })
  const [proofItemDialogState, setProofItemDialogState] = useState<ProofItemDialogState>({ open: false })
  const [hasOcrArtifacts, setHasOcrArtifacts] = useState(false)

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

  if (!currentCase || !book) {
    return null
  }

  const canStartMatching = phase === "ocr_done" || hasOcrArtifacts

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

  async function handleStartOcr() {
    try {
      await startOcr(currentCase.path)
      if (useEvidenceBookStore.getState().phase === "ocr_done") {
        showToast("OCR 预处理已完成", "success")
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error")
    }
  }

  async function handleStartMatching() {
    try {
      await startMatching(currentCase.path)
      if (useEvidenceBookStore.getState().phase === "reviewing") {
        showToast("证据表已生成", "success")
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error")
    }
  }

  async function handleUpdateEntry(
    groupId: string,
    entryId: string,
    patch: Partial<Omit<EvidenceTableEntry, "id" | "proofItemId" | "number">>,
  ) {
    try {
      await updateTableEntry(currentCase.path, groupId, entryId, patch)
      showToast("证据表条目已更新", "success")
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error")
      throw error
    }
  }

  async function handleExport(target: "drafts" | "notes") {
    const savedPath = await exportMatchReport(currentCase.path, target)
    if (savedPath) {
      showToast(`匹配报告已导出到 ${savedPath}`, "success")
    }
  }

  if (phase === "ocr_processing") {
    return (
      <EvidenceBookProgress
        type="ocr"
        done={ocrProgress.done}
        total={ocrProgress.total}
        current={ocrProgress.currentFile}
        onCancel={cancelProcessing}
      />
    )
  }

  if (phase === "matching") {
    return (
      <EvidenceBookProgress
        type="matching"
        done={matchProgress.done}
        total={matchProgress.total}
        current={matchProgress.currentLabel}
        onCancel={cancelProcessing}
      />
    )
  }

  if (phase === "reviewing") {
    return (
      <EvidenceBookResults
        book={book}
        matchReport={matchReport}
        onUpdateEntry={(groupId, entryId, patch) => handleUpdateEntry(groupId, entryId, patch)}
        onExport={handleExport}
        onBackToSetup={() => useEvidenceBookStore.setState({ phase: "setup", error: null })}
        onRerunMatching={() => void handleStartMatching()}
      />
    )
  }

  if (phase === "error") {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="w-full max-w-xl rounded-2xl border bg-card p-8 shadow-sm">
          <h2 className="text-2xl font-semibold tracking-tight">证据册处理失败</h2>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">{error || "发生未知错误。"}</p>
          <div className="mt-6 flex flex-wrap gap-2">
            <Button type="button" onClick={() => void retryLastAction()}>
              重试
            </Button>
            <Button type="button" variant="outline" onClick={() => void loadBook(currentCase.path)}>
              返回设置
            </Button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <>
      <EvidenceBookSetup
        book={book}
        canStartMatching={canStartMatching}
        onEditMeta={() => setMetaDialogOpen(true)}
        onStartOcr={() => void handleStartOcr()}
        onStartMatching={() => void handleStartMatching()}
        onCreateGroup={() => setGroupDialogState({ open: true })}
        onEditGroup={(group) => setGroupDialogState({ open: true, initialValue: group })}
        onDeleteGroup={(group) => void handleDeleteGroup(group)}
        onCreateProofItem={(group) => setProofItemDialogState({ open: true, group })}
        onEditProofItem={(group, item) => setProofItemDialogState({ open: true, group, initialValue: item })}
        onDeleteProofItem={(group, item) => void handleDeleteProofItem(group, item)}
      />

      <EvidenceMetaDialog
        open={metaDialogOpen}
        onOpenChange={setMetaDialogOpen}
        initialValue={book}
        onSave={handleSaveMeta}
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
