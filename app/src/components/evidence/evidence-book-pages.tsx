import { useEffect, useMemo, useState } from "react"
import { DndContext, closestCenter, type DragEndEvent } from "@dnd-kit/core"
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { save as saveDialog } from "@tauri-apps/plugin-dialog"
import { Download, Eye, GripVertical, RefreshCw, Save as SaveIcon, TriangleAlert } from "lucide-react"
import { buildEvidencePrintPdf, getPdfPageCount, type BuildEvidencePrintPdfSkippedFile } from "@/commands/documents"
import { copyFile, fileExists } from "@/commands/fs"
import { SafePdfPreview } from "@/components/editor/safe-pdf-preview"
import { Badge } from "@/components/ui/badge"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Button } from "@/components/ui/button"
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
import { useEvidenceBookStore } from "@/stores/evidence-book-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import { createAppError, toAppError } from "@/lib/app-error"
import type { EvidenceBook } from "@/types/evidence"

interface EvidenceBookPagesProps {
  book: EvidenceBook
  casePath: string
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

function formatDateStamp() {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, "0")
  const day = String(now.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

function getCachedPrintPdfPath(casePath: string) {
  return joinPath(casePath, ".zhenguo", "evidence-book-print.pdf")
}

async function resolveUniqueExportPath(casePath: string, baseName: string) {
  for (let index = 0; index < 100; index += 1) {
    const suffix = index === 0 ? "" : `-${index + 1}`
    const candidate = joinPath(casePath, "exports", `${baseName}${suffix}.pdf`)
    if (!(await fileExists(candidate))) {
      return candidate
    }
  }

  return joinPath(casePath, "exports", `${baseName}-${Date.now()}.pdf`)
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
}

function SortablePageItem({ item, status, onPreview }: SortablePageItemProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.filePath,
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
        "rounded-xl border transition-[box-shadow,border-color,background-color]",
        (status === "skipped" || status === "unsupported") && "border-amber-300 bg-amber-50/70",
        status !== "skipped" && status !== "unsupported" && "hover:border-primary/40 hover:bg-surface-hover",
        isDragging && "border-primary/50 bg-card shadow-lg",
      )}
    >
      <div className="flex items-stretch gap-1">
        <Button unstyled
          variant="ghost"
          type="button"
          className="flex shrink-0 items-start px-3 py-3 text-muted-foreground/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring touch-none"
          aria-label={`拖动排序 ${getFileName(item.filePath)}`}
          tooltip="拖动调整顺序"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="mt-0.5 h-4 w-4 cursor-grab active:cursor-grabbing" />
        </Button>

        <Button unstyled
          variant="ghost"
          type="button"
          onClick={() => onPreview(item.filePath)}
          className="min-w-0 flex-1 px-1 py-3 pr-4 text-left"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="truncate font-medium text-foreground">{getFileName(item.filePath)}</div>
              <div className="mt-1 text-xs text-muted-foreground">{item.filePath}</div>
            </div>
            <Badge variant="muted" className="text-[11px]">
              {formatFileKind(item.filePath)}
            </Badge>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="primary">
              页码 {formatPageRange(item)}
            </Badge>
            <Badge variant="muted">
              {item.pageCount} 页
            </Badge>
            <Badge variant={badgeVariant}>
              {badgeLabel}
            </Badge>
          </div>

          <div className="mt-3 flex items-center gap-1 text-xs text-muted-foreground">
            <Eye className="h-3.5 w-3.5" />
            打开原件预览
          </div>
        </Button>
      </div>
    </div>
  )
}

export function EvidenceBookPages({ book, casePath }: EvidenceBookPagesProps) {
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
  const exportBaseName = `evidence-book-print-${formatDateStamp()}`

  async function handleBuildPdf() {
    if (building) {
      return
    }

    if (!items.some((item) => isEvidencePrintablePath(item.filePath))) {
      showToast("当前没有可生成装册 PDF 的 PDF 或图片文件。", "info")
      return
    }

    setBuilding(true)
    setError(null)
    setBuildSkippedFiles([])
    try {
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
      showToast(`装册 PDF 已生成，共 ${buildResult.totalPages} 页。`, "success")
    } catch (buildError) {
      const appError = toAppError(buildError)
      if (appError.code !== "ABORTED") {
        setError(appError.hint ? `${appError.detail}（${appError.hint}）` : appError.detail)
        showErrorToast(buildError, { operation: "装册" })
      }
    } finally {
      setBuilding(false)
    }
  }

  async function handleExportToExports() {
    if (!mergedPdfPath) {
      showToast("请先生成装册 PDF。", "info")
      return
    }

    setSavingTarget("exports")
    try {
      const destination = await resolveUniqueExportPath(casePath, exportBaseName)
      await copyFile(mergedPdfPath, destination)
      showToast(`已导出到 ${destination}`, "success")
    } catch (saveError) {
      showErrorToast(saveError, { operation: "导出" })
    } finally {
      setSavingTarget(null)
    }
  }

  async function handleSaveAs() {
    if (!mergedPdfPath) {
      showToast("请先生成装册 PDF。", "info")
      return
    }

    setSavingTarget("save-as")
    try {
      const destination = await saveDialog({
        defaultPath: joinPath(casePath, "exports", `${exportBaseName}.pdf`),
        title: "另存为",
      })
      if (!destination) {
        return
      }

      await copyFile(mergedPdfPath, destination)
      showToast(`已另存为 ${destination}`, "success")
    } catch (saveError) {
      showErrorToast(saveError, { operation: "另存为" })
    } finally {
      setSavingTarget(null)
    }
  }

  function previewSourceFile(filePath: string) {
    setPreviewFile(joinPath(casePath, filePath))
  }

  function handleDragEnd(event: DragEndEvent) {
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

  return (
    <div className="h-full">
      <ScrollArea className="h-full">
        <div className="flex w-full flex-col gap-6 p-8">
          {!loading && error ? (
            <div className="rounded-2xl border border-destructive/30 bg-destructive/5 px-5 py-4 text-sm text-destructive">
              {error}
            </div>
          ) : null}

          {!hasTableEntries ? (
            <div className="rounded-2xl border bg-card p-10 text-center text-sm text-muted-foreground shadow-sm">
              请先生成证据表，再进行装册。装册顺序和页码回填都依赖证据表中的文件绑定。
            </div>
          ) : loading ? (
            <div className="rounded-2xl border bg-card p-10 text-center text-sm text-muted-foreground shadow-sm">
              正在读取装册顺序...
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-2xl border bg-card p-10 text-center text-sm text-muted-foreground shadow-sm">
              <p>证据表里还没有可参与装册的 PDF 或图片。</p>
              {sourceIssues.length > 0 ? (
                <div className="mx-auto mt-4 max-w-2xl space-y-1 text-left text-xs text-amber-700">
                  {sourceIssues.slice(0, 8).map((issue) => (
                    <div key={`${issue.filePath}:${issue.reason}`} className="break-all">
                      {issue.filePath}：{issue.reason}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="grid min-h-[72vh] gap-6 xl:grid-cols-[420px_minmax(0,1fr)]">
              <section className="min-h-0 rounded-2xl border bg-card shadow-sm">
                <div className="flex items-center justify-between gap-3 border-b px-5 py-4">
                  <div>
                    <h2 className="text-lg font-semibold">装册顺序</h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      这里只显示证据表已绑定的文件；拖动左侧手柄可调整实际装册顺序。
                    </p>
                  </div>
                  {hasManualOrderOverride ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void handleResetPageOrder()}
                    >
                      恢复默认顺序
                    </Button>
                  ) : null}
                </div>
                <div className="max-h-[72vh] overflow-y-auto p-3">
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
                              !mergedPdfPath || previewNeedsRefresh
                                  ? "ready"
                                  : buildSkippedPathSet.has(item.filePath)
                                    ? "skipped"
                                    : "included"
                            }
                            onPreview={previewSourceFile}
                          />
                        ))}
                      </div>
                    </SortableContext>
                  </DndContext>
                </div>
              </section>

              <section className="min-h-0 rounded-2xl border bg-card shadow-sm">
                <div className="border-b px-5 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-2">
                      <div>
                        <h2 className="text-lg font-semibold">证据装册</h2>
                        <p className="mt-1 text-sm text-muted-foreground">
                          当前预览文件：{mergedPdfPath ? getFileName(mergedPdfPath) : "尚未生成"}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                        <Badge variant="muted" size="md">已绑定文件 {boundFileCount}</Badge>
                        <Badge variant="muted" size="md">顺序页数 {orderedTotalPages}</Badge>
                        <Badge variant="muted" size="md">可装册 {printableCount}</Badge>
                        <Badge variant="muted" size="md">装册 PDF {mergedPdfPages}</Badge>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => void handleBuildPdf()}
                        disabled={loading || building}
                      >
                        <RefreshCw className={cn("h-4 w-4", building && "animate-spin")} />
                        {building ? "生成中..." : "生成装册 PDF"}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => void handleExportToExports()}
                        disabled={!mergedPdfPath || loading || building || savingTarget !== null}
                      >
                        <Download className="h-4 w-4" />
                        {savingTarget === "exports" ? "导出中..." : "导出到 exports"}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => void handleSaveAs()}
                        disabled={!mergedPdfPath || loading || building || savingTarget !== null}
                      >
                        <SaveIcon className="h-4 w-4" />
                        {savingTarget === "save-as" ? "保存中..." : "另存为"}
                      </Button>
                    </div>
                  </div>

                  <div className="mt-4 space-y-3">
                    {previewNeedsRefresh ? (
                      <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                        <div>有更新！请点击“生成装册 PDF”同步页码和预览。</div>
                      </div>
                    ) : null}

                    {sourceIssues.length > 0 ? (
                      <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                        <div className="space-y-1">
                          <div>有 {sourceIssues.length} 个已绑定文件未通过装册预检，修复前不会生成不完整 PDF。</div>
                          {sourceIssues.slice(0, 8).map((issue) => (
                            <div key={`${issue.filePath}:${issue.reason}`} className="break-all text-xs text-amber-700">
                              {issue.filePath}：{issue.reason}
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {buildSkippedFiles.length > 0 && mergedPdfPath && !previewNeedsRefresh ? (
                      <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                        <div className="space-y-1">
                          <div>上次生成时有 {buildSkippedFiles.length} 个文件未纳入装册 PDF，已在左侧列表标记。</div>
                          <div className="text-xs text-amber-700">
                            常见原因：文件损坏、格式异常，或底层 PDF 合并时被跳过。
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="h-[72vh]">
                  {mergedPdfPath ? (
                    <SafePdfPreview
                      filePath={mergedPdfPath}
                      fileName={getFileName(mergedPdfPath)}
                      title="装册 PDF 预览"
                      version={previewVersion}
                      className="rounded-b-2xl"
                    />
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
                      <TriangleAlert className="h-10 w-10 text-muted-foreground/40" />
                      <p>当前还没有装册 PDF。</p>
                      <p>点击上方“生成装册 PDF”后，会在这里预览最新结果。</p>
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}
        </div>
      </ScrollArea>
    </div>
  )
}
