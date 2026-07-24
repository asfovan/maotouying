import { useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import { DndContext, closestCenter, type DragEndEvent } from "@dnd-kit/core"
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { save as saveDialog } from "@tauri-apps/plugin-dialog"
import { ChevronDown, Download, ExternalLink, Eye, Files, GripVertical, RefreshCw, Save as SaveIcon, TriangleAlert } from "lucide-react"
import { buildEvidencePrintPdf, getPdfPageCount, type BuildEvidencePrintPdfSkippedFile } from "@/commands/documents"
import { fileExists } from "@/commands/fs"
import { SafePdfPreview } from "@/components/editor/safe-pdf-preview"
import { Badge } from "@/components/ui/badge"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  analyzeEvidenceSources,
  buildEvidencePagination,
  collectEvidencePathsFromBook,
  getEvidenceSourceExtension,
  getEvidenceSourceIssues,
  isEvidencePrintablePath,
  mergeManualPageOrder,
  type EvidenceSourceIssue,
  type EvidencePaginationItem,
} from "@/lib/evidence-pagination"
import { readPageOrder } from "@/lib/evidence-book-store"
import { cn } from "@/lib/utils"
import { listOcrCandidates } from "@/lib/ocr-cache"
import { getFileName, joinPath, relativePath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { useEvidenceBookStore } from "@/stores/evidence-book-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import { createAppError, toAppError } from "@/lib/app-error"
import {
  buildEvidencePdfExportBaseName,
  copyEvidencePdfVerified,
  exportEvidencePdfToCaseExports,
  isEvidencePdfReusable,
} from "@/lib/evidence-pdf-export"
import type { EvidenceBook } from "@/types/evidence"

interface EvidenceBookPagesProps {
  book: EvidenceBook
  casePath: string
  actionsPortal: HTMLDivElement | null
  canMutateOrder: boolean
  mutationDisabledReason?: string
}

function formatPageRange(item: EvidencePaginationItem) {
  return item.pageCount <= 1 ? `${item.startPage}` : `${item.startPage}-${item.endPage}`
}

function formatFileKind(filePath: string) {
  const ext = getEvidenceSourceExtension(filePath)
  switch (ext) {
    case "pdf":
      return "PDF"
    case "jpg":
    case "jpeg":
    case "png":
      return "图片"
    case "docx":
      return "DOCX"
    default:
      return ext.toUpperCase() || "文件"
  }
}

function getCachedPrintPdfPath(casePath: string) {
  return joinPath(casePath, ".zhenguo", "evidence-book-print.pdf")
}

function recalculatePaginationItems(items: EvidencePaginationItem[]) {
  let currentPage = 1

  return items.map((item) => {
    const startPage = currentPage
    const endPage = currentPage + item.pageCount - 1
    currentPage += item.pageCount

    return {
      ...item,
      startPage,
      endPage,
    }
  })
}

function buildOrderSignature(filePaths: string[]) {
  return filePaths.join("\n")
}

interface SortablePageItemProps {
  item: EvidencePaginationItem
  status: "ready" | "included" | "skipped" | "unsupported"
  onPreview: (filePath: string) => void
  canMutateOrder: boolean
  mutationDisabledReason?: string
}

function SortablePageItem({
  item,
  status,
  onPreview,
  canMutateOrder,
  mutationDisabledReason,
}: SortablePageItemProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.filePath,
    disabled: !canMutateOrder,
  })
  const badgeLabel =
    status === "included"
      ? "已纳入本次 PDF"
      : status === "skipped"
        ? "未纳入本次 PDF"
        : status === "unsupported"
          ? "不支持直接装册"
          : "可装册"
  const badgeVariant =
    status === "included"
      ? "success"
      : status === "skipped"
        ? "warning"
        : status === "unsupported"
          ? "neutral"
          : "primary"

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
      className={cn(
        "rounded-[16px] border border-transparent bg-[#F2EEE6] transition-[box-shadow,border-color,background-color] dark:bg-[var(--skill-muted)]",
        (status === "skipped" || status === "unsupported") && "border-amber-300 bg-amber-50/80 dark:border-amber-900/60 dark:bg-amber-950/20",
        status !== "skipped" && status !== "unsupported" && "hover:bg-[#E7E4DB] dark:hover:bg-[var(--skill-muted-hover)]",
        isDragging && "border-[var(--skill-accent)]/40 bg-[var(--skill-card)] shadow-lg",
      )}
    >
      <div className="flex items-stretch">
        <Button
          unstyled
          type="button"
          className="flex shrink-0 touch-none items-start rounded-l-[16px] px-2.5 py-3 text-[var(--skill-muted-foreground)] hover:bg-black/5 hover:text-[var(--skill-foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--skill-accent)]/35"
          aria-label={`拖动排序 ${getFileName(item.filePath)}`}
          tooltip={canMutateOrder ? "拖动调整顺序" : mutationDisabledReason}
          disabled={!canMutateOrder}
          {...attributes}
          {...listeners}
        >
          <GripVertical className="mt-0.5 size-4 cursor-grab active:cursor-grabbing" aria-hidden="true" />
        </Button>

        <Button
          unstyled
          type="button"
          onClick={() => onPreview(item.filePath)}
          className="min-w-0 flex-1 rounded-r-[16px] py-3 pr-3 pl-1 text-left"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold">{getFileName(item.filePath)}</div>
              <div className="mt-0.5 truncate font-mono text-[10px] text-[var(--skill-muted-foreground)]">{item.filePath}</div>
            </div>
            <Badge variant="muted" size="xs">
              {formatFileKind(item.filePath)}
            </Badge>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <Badge variant="primary" size="xs">
              页码 {formatPageRange(item)}
            </Badge>
            <Badge variant="muted" size="xs">
              {item.pageCount} 页
            </Badge>
            <Badge variant={badgeVariant} size="xs">
              {badgeLabel}
            </Badge>
          </div>

          <div className="mt-2.5 flex items-center gap-1 text-[10px] text-[var(--skill-muted-foreground)]">
            <Eye className="size-3" aria-hidden="true" />
            打开原件预览
          </div>
        </Button>
      </div>
    </div>
  )
}

export function EvidenceBookPages({
  book,
  casePath,
  actionsPortal,
  canMutateOrder,
  mutationDisabledReason,
}: EvidenceBookPagesProps) {
  const openFileTab = useAppStore((state) => state.openFileTab)
  const computePageNumbers = useEvidenceBookStore((state) => state.computePageNumbers)
  const reorderPages = useEvidenceBookStore((state) => state.reorderPages)
  const resetPageOrder = useEvidenceBookStore((state) => state.resetPageOrder)
  const setPreviewFile = useEvidenceBookStore((state) => state.setPreviewFile)
  const hasTableEntries = book.groups.some((group) => group.tableEntries.length > 0)
  const [items, setItems] = useState<EvidencePaginationItem[]>([])
  const [mergedPdfPath, setMergedPdfPath] = useState<string | null>(null)
  const [mergedPdfPages, setMergedPdfPages] = useState(0)
  const [buildSkippedFiles, setBuildSkippedFiles] = useState<BuildEvidencePrintPdfSkippedFile[]>([])
  const [sourceIssues, setSourceIssues] = useState<EvidenceSourceIssue[]>([])
  const [boundFileCount, setBoundFileCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [building, setBuilding] = useState(false)
  const [savingTarget, setSavingTarget] = useState<"exports" | "save-as" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [previewVersion, setPreviewVersion] = useState(0)
  const [builtOrderSignature, setBuiltOrderSignature] = useState<string | null>(null)
  const [defaultOrderSignature, setDefaultOrderSignature] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  async function loadPaginationSnapshot() {
    const evidenceDir = joinPath(casePath, "evidence")
    const availablePaths = (
      await listOcrCandidates(evidenceDir, casePath).catch(() => [])
    ).map((entry) => entry.relativePath)
    const sourceAnalysis = analyzeEvidenceSources(book, availablePaths)

    const manualOrder = await readPageOrder(casePath)
    const automaticPaths = mergeManualPageOrder(
      null,
      sourceAnalysis.printablePaths,
      collectEvidencePathsFromBook(book),
    )
    const orderedPaths = mergeManualPageOrder(
      manualOrder,
      sourceAnalysis.printablePaths,
      collectEvidencePathsFromBook(book),
    )

    const pageCountResults = await Promise.all(
      orderedPaths.map(async (filePath) => {
        try {
          return {
            filePath,
            pageCount: await getPdfPageCount(joinPath(casePath, filePath)),
            issue: null,
          }
        } catch (pageCountError) {
          return {
            filePath,
            pageCount: 1,
            issue: {
              filePath,
              reason: pageCountError instanceof Error ? pageCountError.message : String(pageCountError),
            } satisfies EvidenceSourceIssue,
          }
        }
      }),
    )
    const pageCounts = Object.fromEntries(
      pageCountResults.map((result) => [result.filePath, result.pageCount]),
    )
    const pagination = buildEvidencePagination(orderedPaths, pageCounts)
    let mergedPdfPath: string | null = null
    let mergedPdfPages = 0
    const cachedPdfPath = getCachedPrintPdfPath(casePath)

    if (await fileExists(cachedPdfPath)) {
      mergedPdfPath = cachedPdfPath
      mergedPdfPages = await getPdfPageCount(cachedPdfPath).catch(() => 0)
    }

    return {
      automaticPaths,
      pagination,
      boundFileCount: sourceAnalysis.boundPaths.length,
      sourceIssues: [
        ...getEvidenceSourceIssues(sourceAnalysis),
        ...pageCountResults
          .map((result) => result.issue)
          .filter((issue): issue is EvidenceSourceIssue => issue !== null),
      ],
      mergedPdfPath,
      mergedPdfPages,
    }
  }

  useEffect(() => {
    setBuiltOrderSignature(null)
    setDefaultOrderSignature(null)
  }, [casePath])

  useEffect(() => {
    if (!hasTableEntries) {
      setItems([])
      setMergedPdfPath(null)
      setMergedPdfPages(0)
      setBuildSkippedFiles([])
      setSourceIssues([])
      setBoundFileCount(0)
      setBuiltOrderSignature(null)
      setError(null)
      setLoading(false)
      return
    }

    let cancelled = false

    async function loadPageOrder() {
      setLoading(true)
      setError(null)

      try {
        const snapshot = await loadPaginationSnapshot()
        const snapshotSignature = buildOrderSignature(
          snapshot.pagination.items.map((item) => item.filePath),
        )
        const automaticSignature = buildOrderSignature(snapshot.automaticPaths)

        if (cancelled) {
          return
        }

        setItems(snapshot.pagination.items)
        setMergedPdfPath(snapshot.mergedPdfPath)
        setMergedPdfPages(snapshot.mergedPdfPages)
        setBuildSkippedFiles([])
        setSourceIssues(snapshot.sourceIssues)
        setBoundFileCount(snapshot.boundFileCount)
        setPreviewVersion(Date.now())
        setDefaultOrderSignature(automaticSignature)
        if (snapshot.mergedPdfPath) {
          setBuiltOrderSignature((current) => current ?? snapshotSignature)
        } else {
          setBuiltOrderSignature(null)
        }
      } catch (loadError) {
        if (cancelled) {
          return
        }

        setItems([])
        setMergedPdfPath(null)
        setMergedPdfPages(0)
        setBuildSkippedFiles([])
        setSourceIssues([])
        setBoundFileCount(0)
        setBuiltOrderSignature(null)
        setDefaultOrderSignature(null)
        setError(loadError instanceof Error ? loadError.message : String(loadError))
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    void loadPageOrder()

    return () => {
      cancelled = true
    }
  }, [book, casePath, hasTableEntries, reloadKey])

  const buildSkippedPathSet = useMemo(
    () =>
      new Set(
        buildSkippedFiles
          .map((file) => relativePath(casePath, file.path))
          .filter((filePath): filePath is string => Boolean(filePath)),
      ),
    [buildSkippedFiles, casePath],
  )
  const printableCount = useMemo(
    () => items.filter((item) => isEvidencePrintablePath(item.filePath)).length,
    [items],
  )
  const orderedTotalPages = items.length > 0 ? (items[items.length - 1]?.endPage ?? 0) : 0
  const currentOrderSignature = useMemo(
    () => buildOrderSignature(items.map((item) => item.filePath)),
    [items],
  )
  const hasManualOrderOverride = Boolean(
    defaultOrderSignature &&
    currentOrderSignature !== defaultOrderSignature,
  )
  const previewNeedsRefresh = Boolean(
    mergedPdfPath &&
    (sourceIssues.length > 0 ||
      (builtOrderSignature && currentOrderSignature !== builtOrderSignature)),
  )
  async function generateLatestPdf() {
    setError(null)
    setBuildSkippedFiles([])
    const preflightSnapshot = await loadPaginationSnapshot()
    setSourceIssues(preflightSnapshot.sourceIssues)
    setBoundFileCount(preflightSnapshot.boundFileCount)
    if (preflightSnapshot.sourceIssues.length > 0) {
      throw createAppError("FILE_IO", "证据材料预检未通过，未生成装册 PDF。", {
        hint: preflightSnapshot.sourceIssues
          .slice(0, 8)
          .map((issue) => `${issue.filePath}（${issue.reason}）`)
          .join("；"),
      })
    }
    await computePageNumbers(casePath, { silent: true })
    const snapshot = await loadPaginationSnapshot()
    setItems(snapshot.pagination.items)
    const buildResult = await buildEvidencePrintPdf(
      snapshot.pagination.items.map((item) => joinPath(casePath, item.filePath)),
      getCachedPrintPdfPath(casePath),
    )
    setMergedPdfPath(buildResult.outputPath)
    setMergedPdfPages(buildResult.totalPages)
    setBuildSkippedFiles(buildResult.skippedFiles)
    setSourceIssues(snapshot.sourceIssues)
    setBoundFileCount(snapshot.boundFileCount)
    setPreviewVersion(Date.now())
    setBuiltOrderSignature(
      buildOrderSignature(snapshot.pagination.items.map((item) => item.filePath)),
    )

    return buildResult
  }

  async function resolvePdfForExport() {
    if (mergedPdfPath && await fileExists(mergedPdfPath)) {
      const actualPages = await getPdfPageCount(mergedPdfPath).catch(() => 0)
      if (isEvidencePdfReusable({
        previewNeedsRefresh,
        cachedPages: mergedPdfPages,
        actualPages,
      })) {
        return {
          outputPath: mergedPdfPath,
          totalPages: actualPages,
          reused: true,
        }
      }
    }

    setBuilding(true)
    const buildResult = await generateLatestPdf()
    return {
      outputPath: buildResult.outputPath,
      totalPages: buildResult.totalPages,
      reused: false,
    }
  }

  function handlePdfActionError(actionError: unknown, operation: "装册" | "导出" | "另存为") {
    const appError = toAppError(actionError)
    if (appError.code !== "ABORTED") {
      setError(appError.hint ? `${appError.detail}（${appError.hint}）` : appError.detail)
      showErrorToast(actionError, { operation })
    }
  }

  async function handleBuildPdf() {
    if (building || savingTarget !== null) {
      return
    }

    if (!items.some((item) => isEvidencePrintablePath(item.filePath))) {
      showToast("当前没有可生成装册 PDF 的 PDF 或图片文件。", "info")
      return
    }

    setBuilding(true)
    try {
      const buildResult = await generateLatestPdf()
      showToast(`装册 PDF 已生成，共 ${buildResult.totalPages} 页。`, "success")
    } catch (buildError) {
      handlePdfActionError(buildError, "装册")
    } finally {
      setBuilding(false)
    }
  }

  async function handleExportToExports() {
    if (building || savingTarget !== null) {
      return
    }

    if (!items.some((item) => isEvidencePrintablePath(item.filePath))) {
      showToast("请先生成装册 PDF。", "info")
      return
    }

    setSavingTarget("exports")
    try {
      const exportSource = await resolvePdfForExport()
      const exportResult = await exportEvidencePdfToCaseExports({
        casePath,
        sourcePath: exportSource.outputPath,
        expectedPages: exportSource.totalPages,
        baseName: buildEvidencePdfExportBaseName("evidence-book-print"),
        documentLabel: "装册 PDF",
      })
      showToast(
        `${exportSource.reused ? "当前最新装册 PDF 已导出" : "装册 PDF 已更新并导出"}，共 ${exportResult.totalPages} 页：${exportResult.destinationPath}`,
        "success",
      )
    } catch (saveError) {
      handlePdfActionError(saveError, "导出")
    } finally {
      setBuilding(false)
      setSavingTarget(null)
    }
  }

  async function handleSaveAs() {
    if (building || savingTarget !== null) {
      return
    }

    if (!items.some((item) => isEvidencePrintablePath(item.filePath))) {
      showToast("请先生成装册 PDF。", "info")
      return
    }

    setSavingTarget("save-as")
    try {
      const destination = await saveDialog({
        defaultPath: joinPath(
          casePath,
          "exports",
          `${buildEvidencePdfExportBaseName("evidence-book-print")}.pdf`,
        ),
        title: "另存为",
      })
      if (!destination) {
        return
      }

      const exportSource = await resolvePdfForExport()
      const totalPages = await copyEvidencePdfVerified({
        sourcePath: exportSource.outputPath,
        destinationPath: destination,
        expectedPages: exportSource.totalPages,
        documentLabel: "装册 PDF",
      })
      showToast(
        `${exportSource.reused ? "当前最新装册 PDF 已另存为" : "装册 PDF 已更新并另存为"}，共 ${totalPages} 页：${destination}`,
        "success",
      )
    } catch (saveError) {
      handlePdfActionError(saveError, "另存为")
    } finally {
      setBuilding(false)
      setSavingTarget(null)
    }
  }

  function previewSourceFile(filePath: string) {
    setPreviewFile(joinPath(casePath, filePath))
  }

  function handleDragEnd(event: DragEndEvent) {
    if (!canMutateOrder) {
      return
    }
    const { active, over } = event
    if (!over || active.id === over.id) {
      return
    }

    const oldIndex = items.findIndex((item) => item.filePath === active.id)
    const newIndex = items.findIndex((item) => item.filePath === over.id)
    if (oldIndex < 0 || newIndex < 0) {
      return
    }

    const reordered = arrayMove(items, oldIndex, newIndex)
    const recalculated = recalculatePaginationItems(reordered)
    setItems(recalculated)
    const recalculatedSignature = buildOrderSignature(
      recalculated.map((item) => item.filePath),
    )

    if (defaultOrderSignature && recalculatedSignature === defaultOrderSignature) {
      void resetPageOrder(casePath)
      return
    }

    void reorderPages(casePath, recalculated.map((item) => item.filePath))
  }

  async function handleResetPageOrder() {
    if (!canMutateOrder) {
      return
    }
    try {
      await resetPageOrder(casePath)
      setReloadKey((current) => current + 1)
    } catch (resetError) {
      showToast(
        `恢复默认顺序失败：${resetError instanceof Error ? resetError.message : String(resetError)}`,
        "error",
      )
    }
  }

  function handleOpenInWorkspace() {
    if (!mergedPdfPath || openFileTab(mergedPdfPath)) {
      return
    }

    showToast("无法在主工作区打开装册 PDF。", "error")
  }

  const buildPdfLabel = building
    ? "正在生成装册 PDF"
    : mergedPdfPath
      ? "重新生成装册 PDF"
      : "生成装册 PDF"
  const buildPdfTooltip = loading
    ? "正在加载装册信息"
    : savingTarget !== null
      ? "正在保存或导出装册 PDF"
      : items.length === 0
        ? "暂无可装册文件"
        : buildPdfLabel

  return (
    <>
      {actionsPortal ? createPortal(
        <div className="flex flex-wrap items-center justify-end gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger
              type="button"
              disabled={!mergedPdfPath || loading || building || savingTarget !== null}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--skill-border)] bg-[var(--skill-card)] px-3 text-xs font-medium outline-none transition-colors hover:bg-[var(--skill-muted)] focus-visible:ring-2 focus-visible:ring-[var(--skill-accent)]/35 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {savingTarget ? "保存中…" : "保存与导出"}
              <ChevronDown className="size-3.5" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem className="text-xs" onClick={() => void handleExportToExports()}>
                <Download className="size-4" aria-hidden="true" />
                导出到 exports
              </DropdownMenuItem>
              <DropdownMenuItem className="text-xs" onClick={() => void handleSaveAs()}>
                <SaveIcon className="size-4" aria-hidden="true" />
                另存为
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            type="button"
            size="sm"
            className="h-8 rounded-full bg-[var(--skill-accent)] px-4 text-xs text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
            onClick={() => void handleBuildPdf()}
            disabled={loading || building || savingTarget !== null || items.length === 0}
            tooltip={buildPdfTooltip}
            tooltipSide="bottom"
          >
            <RefreshCw className={cn("size-3.5", building && "animate-spin")} aria-hidden="true" />
            {building ? "生成中…" : mergedPdfPath ? "重新生成" : "生成装册 PDF"}
          </Button>
        </div>,
        actionsPortal,
      ) : null}

      <div className="skills-reference-surface h-full min-h-0 bg-[var(--skill-canvas)] text-[var(--skill-foreground)]">
        <ScrollArea className="h-full">
          <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4 px-4 py-4 sm:px-6 lg:px-8">
            <section className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="证据装册概览">
              <PagesStat label="已绑定文件" value={boundFileCount} />
              <PagesStat label="顺序页数" value={orderedTotalPages} />
              <PagesStat label="可装册文件" value={printableCount} />
              <PagesStat label="装册 PDF" value={`${mergedPdfPages} 页`} />
            </section>

            {!loading && error ? (
              <div className="rounded-[16px] border border-destructive/25 bg-destructive/5 px-3.5 py-3 text-xs leading-5 text-destructive">
                {error}
              </div>
            ) : null}

            {!hasTableEntries ? (
              <PagesEmptyState title="还不能进行装册" description="请先生成证据表；装册顺序和自动页码计算依赖证据表中的文件绑定。" />
            ) : loading ? (
              <PagesEmptyState title="正在读取装册顺序" description="正在检查已绑定材料及其页数，请稍候。" loading />
            ) : items.length === 0 ? (
              <div className="rounded-[22px] border border-dashed border-[var(--skill-border-strong)] bg-[#F2EEE6] px-6 py-10 text-center dark:bg-[var(--skill-muted)]">
                <Files className="mx-auto size-6 text-[var(--skill-muted-foreground)]" aria-hidden="true" />
                <h2 className="mt-3 text-sm font-semibold">没有可装册材料</h2>
                <p className="mt-1 text-xs text-[var(--skill-muted-foreground)]">证据表里还没有可参与装册的 PDF 或图片。</p>
                {sourceIssues.length > 0 ? (
                  <div className="mx-auto mt-4 max-w-2xl space-y-1 rounded-[14px] bg-amber-50 px-3 py-2 text-left text-[10px] text-amber-800 dark:bg-amber-950/20 dark:text-amber-300">
                    {sourceIssues.slice(0, 8).map((issue) => (
                      <div key={`${issue.filePath}:${issue.reason}`} className="break-all font-mono">
                        {issue.filePath}：{issue.reason}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="grid min-h-[620px] grid-cols-[360px_minmax(0,1fr)] gap-4">
                <section className="min-h-0 overflow-hidden rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] shadow-[0_1px_2px_rgb(31_38_33_/_3%)]">
                  <div className="flex items-center justify-between gap-3 border-b border-[var(--skill-border)] px-4 py-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h2 className="text-sm font-semibold">装册顺序</h2>
                        <Badge variant="muted" size="xs">{items.length} 个文件</Badge>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-[var(--skill-muted-foreground)]">拖动手柄调整顺序，点击文件打开原件。</p>
                    </div>
                    {hasManualOrderOverride ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 shrink-0 rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] px-3 text-[11px] shadow-none"
                        onClick={() => void handleResetPageOrder()}
                        disabled={!canMutateOrder}
                        tooltip={!canMutateOrder ? mutationDisabledReason : "恢复默认装册顺序"}
                      >
                        恢复默认顺序
                      </Button>
                    ) : null}
                  </div>
                  <div className="max-h-[min(70vh,780px)] overflow-y-auto p-2.5">
                    <DndContext collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                      <SortableContext
                        items={items.map((item) => item.filePath)}
                        strategy={verticalListSortingStrategy}
                      >
                        <div className="space-y-2">
                          {items.map((item) => (
                            <SortablePageItem
                              key={item.filePath}
                              item={item}
                              status={
                                !isEvidencePrintablePath(item.filePath)
                                  ? "unsupported"
                                  : !mergedPdfPath || previewNeedsRefresh
                                    ? "ready"
                                    : buildSkippedPathSet.has(item.filePath)
                                      ? "skipped"
                                      : "included"
                              }
                              onPreview={previewSourceFile}
                              canMutateOrder={canMutateOrder}
                              mutationDisabledReason={mutationDisabledReason}
                            />
                          ))}
                        </div>
                      </SortableContext>
                    </DndContext>
                  </div>
                </section>

                <section className="min-h-0 overflow-hidden rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] shadow-[0_1px_2px_rgb(31_38_33_/_3%)]">
                  <div className="border-b border-[var(--skill-border)] px-4 py-3">
                    <div className="flex min-w-0 items-center justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="text-sm font-semibold">装册 PDF 预览</h2>
                        <p className="mt-0.5 truncate text-[11px] text-[var(--skill-muted-foreground)]">
                          {mergedPdfPath ? getFileName(mergedPdfPath) : "调整顺序后生成最新装册文件"}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {mergedPdfPath ? <Badge variant="muted" size="xs">{mergedPdfPages} 页</Badge> : null}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] px-3 text-[11px] shadow-none"
                          onClick={handleOpenInWorkspace}
                          disabled={!mergedPdfPath}
                        >
                          <ExternalLink className="size-3.5" aria-hidden="true" />
                          新窗口打开
                        </Button>
                      </div>
                    </div>

                    <div className="mt-3 space-y-2">
                      {previewNeedsRefresh ? (
                        <PagesNotice>顺序或材料已更新，请重新生成装册 PDF 以同步页码和预览。</PagesNotice>
                      ) : null}

                      {sourceIssues.length > 0 ? (
                        <PagesNotice>
                          <div>有 {sourceIssues.length} 个已绑定文件未通过装册预检，修复前不会生成不完整 PDF。</div>
                          <div className="mt-1 space-y-0.5">
                            {sourceIssues.slice(0, 8).map((issue) => (
                              <div key={`${issue.filePath}:${issue.reason}`} className="break-all font-mono text-[10px]">
                                {issue.filePath}：{issue.reason}
                              </div>
                            ))}
                          </div>
                        </PagesNotice>
                      ) : null}

                      {buildSkippedFiles.length > 0 && mergedPdfPath && !previewNeedsRefresh ? (
                        <PagesNotice>上次生成时有 {buildSkippedFiles.length} 个文件未纳入装册 PDF，已在左侧列表标记；通常是文件损坏或格式异常。</PagesNotice>
                      ) : null}
                    </div>
                  </div>

                  <div className="h-[min(66vh,740px)] min-h-[480px]">
                    {mergedPdfPath ? (
                      <SafePdfPreview
                        filePath={mergedPdfPath}
                        fileName={getFileName(mergedPdfPath)}
                        title="装册 PDF 预览"
                        version={previewVersion}
                        className="rounded-b-[22px]"
                      />
                    ) : (
                      <div className="flex h-full flex-col items-center justify-center p-6 text-center">
                        <div className="flex size-11 items-center justify-center rounded-2xl bg-[var(--skill-muted)] text-[var(--skill-muted-foreground)]">
                          <Files className="size-5" aria-hidden="true" />
                        </div>
                        <h3 className="mt-3 text-sm font-semibold">还没有装册 PDF</h3>
                        <p className="mt-1 text-xs leading-5 text-[var(--skill-muted-foreground)]">确认左侧顺序后，点击“生成装册 PDF”。</p>
                      </div>
                    )}
                  </div>
                </section>
              </div>
            )}

            <footer className="px-1 pb-2 text-[11px] leading-5 text-[var(--skill-muted-foreground)]">
              {canMutateOrder
                ? "拖拽顺序会写入现有案件页序配置；证据册数据和历史文件格式保持不变。"
                : "当前为只读顺序；仍可预览、重新生成和导出已有证据内容。"}
            </footer>
          </div>
        </ScrollArea>
      </div>
    </>
  )
}

function PagesStat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-[16px] border border-[var(--skill-border)] bg-[#EEEEEA] px-3.5 py-2.5 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] dark:bg-[var(--skill-muted)]">
      <p className="text-[10px] text-[var(--skill-muted-foreground)]">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
    </div>
  )
}

function PagesNotice({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 rounded-[14px] border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] leading-5 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/20 dark:text-amber-300">
      <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  )
}

function PagesEmptyState({ title, description, loading = false }: { title: string; description: string; loading?: boolean }) {
  return (
    <div className="rounded-[22px] border border-dashed border-[var(--skill-border-strong)] bg-[#F2EEE6] px-6 py-10 text-center dark:bg-[var(--skill-muted)]">
      <Files className={cn("mx-auto size-6 text-[var(--skill-muted-foreground)]", loading && "animate-pulse")} aria-hidden="true" />
      <h2 className="mt-3 text-sm font-semibold">{title}</h2>
      <p className="mt-1 text-xs leading-5 text-[var(--skill-muted-foreground)]">{description}</p>
    </div>
  )
}
