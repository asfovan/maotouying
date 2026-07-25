import { useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import { save as saveDialog } from "@tauri-apps/plugin-dialog"
import {
  ChevronDown,
  Download,
  ExternalLink,
  FileText,
  RefreshCw,
  Save as SaveIcon,
  TriangleAlert,
} from "lucide-react"
import { buildEvidenceCatalogPdf, getPdfPageCount } from "@/commands/documents"
import { fileExists, readFile, writeFile } from "@/commands/fs"
import { SafePdfPreview } from "@/components/editor/safe-pdf-preview"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  analyzeEvidenceCatalogReadiness,
  buildEvidenceCatalogSignature,
  countEvidenceCatalogEntries,
  countEvidenceCatalogMissingPages,
  getEvidenceCatalogPdfPath,
  getEvidenceCatalogSignaturePath,
  type EvidenceCatalogReadiness,
  type EvidenceCatalogTarget,
} from "@/lib/evidence-catalog"
import { getEntryEffectivePageNumbers } from "@/lib/evidence-page-numbers"
import {
  buildEvidencePdfExportBaseName,
  copyEvidencePdfVerified,
  exportEvidencePdfToCaseExports,
  isEvidencePdfReusable,
} from "@/lib/evidence-pdf-export"
import { cn } from "@/lib/utils"
import { listOcrCandidates } from "@/lib/ocr-cache"
import { getFileName, joinPath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { useEvidenceBookStore } from "@/stores/evidence-book-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import { createAppError, toAppError } from "@/lib/app-error"
import type { EvidenceBook } from "@/types/evidence"

interface EvidenceBookCatalogProps {
  book: EvidenceBook
  casePath: string
  actionsPortal: HTMLDivElement | null
  onResolveBlocker: (target: EvidenceCatalogTarget) => void
}

interface CatalogSignatureRecord {
  signature: string
  generatedAt: string
}

async function readCatalogSignature(path: string) {
  const raw = await readFile(path).catch(() => "")
  if (!raw.trim()) {
    return null
  }

  try {
    const parsed = JSON.parse(raw) as Partial<CatalogSignatureRecord>
    return typeof parsed.signature === "string" ? parsed.signature : null
  } catch {
    return null
  }
}

export function EvidenceBookCatalog({
  book,
  casePath,
  actionsPortal,
  onResolveBlocker,
}: EvidenceBookCatalogProps) {
  const openFileTab = useAppStore((state) => state.openFileTab)
  const computePageNumbers = useEvidenceBookStore((state) => state.computePageNumbers)
  const [catalogPdfPath, setCatalogPdfPath] = useState<string | null>(null)
  const [catalogPdfPages, setCatalogPdfPages] = useState(0)
  const [loading, setLoading] = useState(true)
  const [building, setBuilding] = useState(false)
  const [savingTarget, setSavingTarget] = useState<"exports" | "save-as" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [previewVersion, setPreviewVersion] = useState(0)
  const [builtSignature, setBuiltSignature] = useState<string | null>(null)
  const [readiness, setReadiness] = useState<EvidenceCatalogReadiness | null>(null)

  const totalEntries = useMemo(() => countEvidenceCatalogEntries(book), [book])
  const currentSignature = useMemo(() => buildEvidenceCatalogSignature(book), [book])
  const previewNeedsRefresh = Boolean(catalogPdfPath && builtSignature !== currentSignature)
  const blockingEntryCount = readiness?.blockingEntryCount ?? 0
  const pendingEntryCount = readiness?.pendingEntryCount ?? 0
  const sourceIssueEntryCount = readiness?.sourceIssueEntryCount ?? 0
  const sourceIssues = readiness?.sourceIssues ?? []
  const hasBlockers = blockingEntryCount > 0

  async function loadCatalogReadiness(sourceBook: EvidenceBook = book) {
    const evidenceDir = joinPath(casePath, "evidence")
    const availablePaths = (
      await listOcrCandidates(evidenceDir, casePath).catch(() => [])
    ).map((entry) => entry.relativePath)
    return analyzeEvidenceCatalogReadiness(sourceBook, availablePaths)
  }

  useEffect(() => {
    if (totalEntries === 0) {
      setCatalogPdfPath(null)
      setCatalogPdfPages(0)
      setBuiltSignature(null)
      setReadiness(null)
      setError(null)
      setLoading(false)
      return
    }

    if (building) {
      return
    }

    let cancelled = false

    async function loadSnapshot() {
      setLoading(true)
      setReadiness(null)
      setError(null)

      try {
        const pdfPath = getEvidenceCatalogPdfPath(casePath)
        const signaturePath = getEvidenceCatalogSignaturePath(casePath)
        const exists = await fileExists(pdfPath)
        const [pages, savedSignature, nextReadiness] = await Promise.all([
          exists ? getPdfPageCount(pdfPath).catch(() => 0) : Promise.resolve(0),
          readCatalogSignature(signaturePath),
          loadCatalogReadiness(),
        ])

        if (cancelled) {
          return
        }

        setCatalogPdfPath(exists ? pdfPath : null)
        setCatalogPdfPages(pages)
        setBuiltSignature(savedSignature)
        setReadiness(nextReadiness)
        setPreviewVersion(Date.now())
      } catch (loadError) {
        if (cancelled) {
          return
        }

        setCatalogPdfPath(null)
        setCatalogPdfPages(0)
        setBuiltSignature(null)
        setReadiness(null)
        setError(loadError instanceof Error ? loadError.message : String(loadError))
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    void loadSnapshot()

    return () => {
      cancelled = true
    }
  }, [building, casePath, currentSignature, totalEntries])

  async function generateLatestCatalogPdf() {
    setError(null)
    const nextReadiness = await loadCatalogReadiness()
    setReadiness(nextReadiness)
    if (nextReadiness.firstTarget) {
      onResolveBlocker(nextReadiness.firstTarget)
      showToast("检测到待处理条目，已返回证据表定位。", "warning")
      return null
    }
    const paginatedBook = await computePageNumbers(casePath, { silent: true })
    const remainingMissingPages = countEvidenceCatalogMissingPages(paginatedBook)
    if (remainingMissingPages > 0) {
      const firstMissingTarget = paginatedBook.groups.flatMap((group) =>
        group.tableEntries
          .filter((entry) => !getEntryEffectivePageNumbers(entry))
          .map((entry) => ({ groupId: group.id, entryId: entry.id })),
      )[0]
      if (firstMissingTarget) {
        onResolveBlocker(firstMissingTarget)
      }
      throw createAppError(
        "MISSING_CONFIG",
        `自动计算后仍有 ${remainingMissingPages} 条证据未获得装册页码，目录 PDF 未生成。`,
        {
          title: "自动页码计算未完成",
          hint: "这不是要求手工填写页码。请检查相应条目的证据文件绑定后重试。",
        },
      )
    }

    const outputPath = getEvidenceCatalogPdfPath(casePath)
    const signaturePath = getEvidenceCatalogSignaturePath(casePath)
    const nextSignature = buildEvidenceCatalogSignature(paginatedBook)
    const result = await buildEvidenceCatalogPdf(paginatedBook, outputPath)
    await writeFile(
      signaturePath,
      JSON.stringify(
        {
          signature: nextSignature,
          generatedAt: new Date().toISOString(),
        } satisfies CatalogSignatureRecord,
        null,
        2,
      ),
    )

    setCatalogPdfPath(result.outputPath)
    setCatalogPdfPages(result.totalPages)
    setBuiltSignature(nextSignature)
    setPreviewVersion(Date.now())

    return result
  }

  async function resolveCatalogPdfForExport() {
    if (catalogPdfPath && await fileExists(catalogPdfPath)) {
      const actualPages = await getPdfPageCount(catalogPdfPath).catch(() => 0)
      if (isEvidencePdfReusable({
        previewNeedsRefresh,
        cachedPages: catalogPdfPages,
        actualPages,
      })) {
        return {
          outputPath: catalogPdfPath,
          totalPages: actualPages,
          reused: true,
        }
      }
    }

    setBuilding(true)
    const result = await generateLatestCatalogPdf()
    if (!result) {
      throw createAppError("ABORTED", "目录仍有待处理条目，未执行导出。")
    }

    return {
      outputPath: result.outputPath,
      totalPages: result.totalPages,
      reused: false,
    }
  }

  function handleCatalogActionError(actionError: unknown, operation: "生成目录" | "导出" | "另存为") {
    const appError = toAppError(actionError)
    if (appError.code !== "ABORTED") {
      setError(appError.hint ? `${appError.detail}（${appError.hint}）` : appError.detail)
      showErrorToast(actionError, { operation })
    }
  }

  async function handleBuildCatalog() {
    if (building || savingTarget !== null || totalEntries === 0) {
      return
    }

    setBuilding(true)
    try {
      const result = await generateLatestCatalogPdf()
      if (!result) {
        return
      }
      showToast(`目录 PDF 已生成，共 ${result.totalPages} 页。`, "success")
    } catch (buildError) {
      handleCatalogActionError(buildError, "生成目录")
    } finally {
      setBuilding(false)
    }
  }

  async function handleExportToExports() {
    if (building || savingTarget !== null) {
      return
    }

    if (!catalogPdfPath) {
      showToast("请先生成目录 PDF。", "info")
      return
    }

    setSavingTarget("exports")
    try {
      const exportSource = await resolveCatalogPdfForExport()
      const exportResult = await exportEvidencePdfToCaseExports({
        casePath,
        sourcePath: exportSource.outputPath,
        expectedPages: exportSource.totalPages,
        baseName: buildEvidencePdfExportBaseName("evidence-book-catalog"),
        documentLabel: "目录 PDF",
      })
      showToast(
        `${exportSource.reused ? "当前最新目录 PDF 已导出" : "目录 PDF 已更新并导出"}，共 ${exportResult.totalPages} 页：${exportResult.destinationPath}`,
        "success",
      )
    } catch (saveError) {
      handleCatalogActionError(saveError, "导出")
    } finally {
      setBuilding(false)
      setSavingTarget(null)
    }
  }

  async function handleSaveAs() {
    if (building || savingTarget !== null) {
      return
    }

    if (!catalogPdfPath) {
      showToast("请先生成目录 PDF。", "info")
      return
    }

    setSavingTarget("save-as")
    try {
      const destination = await saveDialog({
        defaultPath: joinPath(
          casePath,
          "exports",
          `${buildEvidencePdfExportBaseName("evidence-book-catalog")}.pdf`,
        ),
        title: "另存为",
      })
      if (!destination) {
        return
      }

      const exportSource = await resolveCatalogPdfForExport()
      const totalPages = await copyEvidencePdfVerified({
        sourcePath: exportSource.outputPath,
        destinationPath: destination,
        expectedPages: exportSource.totalPages,
        documentLabel: "目录 PDF",
      })
      showToast(
        `${exportSource.reused ? "当前最新目录 PDF 已另存为" : "目录 PDF 已更新并另存为"}，共 ${totalPages} 页：${destination}`,
        "success",
      )
    } catch (saveError) {
      handleCatalogActionError(saveError, "另存为")
    } finally {
      setBuilding(false)
      setSavingTarget(null)
    }
  }

  function handleOpenInWorkspace() {
    if (!catalogPdfPath || openFileTab(catalogPdfPath)) {
      return
    }

    showToast("无法在主工作区打开目录 PDF。", "error")
  }

  const buildCatalogLabel = building
    ? "正在计算并生成目录 PDF"
    : pendingEntryCount > 0
      ? "处理待补充项"
      : sourceIssueEntryCount > 0
        ? "处理装册文件"
        : catalogPdfPath
          ? "重新生成目录 PDF"
          : "生成目录 PDF"
  const buildCatalogTooltip = loading
    ? "正在加载目录信息"
    : savingTarget !== null
      ? "正在保存或导出目录 PDF"
      : totalEntries === 0
        ? "暂无目录条目"
        : buildCatalogLabel

  return (
    <>
      {actionsPortal ? createPortal(
        <div className="flex flex-wrap items-center justify-end gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger
              type="button"
              disabled={!catalogPdfPath || loading || building || savingTarget !== null}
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
            onClick={() => {
              if (readiness?.firstTarget) {
                onResolveBlocker(readiness.firstTarget)
                return
              }

              void handleBuildCatalog()
            }}
            disabled={loading || building || savingTarget !== null || totalEntries === 0}
            tooltip={buildCatalogTooltip}
            tooltipSide="bottom"
          >
            {hasBlockers ? (
              <TriangleAlert className="size-3.5" aria-hidden="true" />
            ) : (
              <RefreshCw className={cn("size-3.5", building && "animate-spin")} aria-hidden="true" />
            )}
            {building
              ? "计算并生成…"
              : pendingEntryCount > 0
                ? "处理待补充项"
                : sourceIssueEntryCount > 0
                  ? "处理装册文件"
                  : catalogPdfPath
                    ? "重新生成"
                    : "生成目录 PDF"}
          </Button>
        </div>,
        actionsPortal,
      ) : null}

      <ScrollArea
        fadeEdges
        className="skills-reference-surface h-full min-h-0 bg-[var(--skill-canvas)] text-[var(--skill-foreground)] [--scroll-fade-color:var(--skill-canvas)]"
      >
        <div className="mx-auto flex w-full max-w-[1320px] flex-col gap-4 px-4 py-4 sm:px-6 lg:px-8">
          <section className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="证据目录概览">
            <CatalogStat label="证据组" value={book.groups.length} />
            <CatalogStat label="目录条目" value={totalEntries} />
            <CatalogStat
              label="待处理条目"
              value={loading && !readiness ? "…" : blockingEntryCount}
              warning={blockingEntryCount > 0}
            />
            <CatalogStat label="目录 PDF" value={`${catalogPdfPages} 页`} />
          </section>

          {previewNeedsRefresh || hasBlockers || error ? (
            <div className="space-y-2">
              {previewNeedsRefresh ? <CatalogNotice>证据表内容或页码已变化，请重新生成目录 PDF。</CatalogNotice> : null}
              {pendingEntryCount > 0 ? (
                <CatalogNotice>
                  <p>还有 {pendingEntryCount} 条“待补充”证据，暂不能生成目录。</p>
                  <p className="mt-1">
                    请在证据表中重新匹配对应证据组，或手工补齐证据名称、内容并绑定 PDF/JPG/JPEG/PNG。处理完成后，页码会在生成目录时自动计算，无需手工填写。
                  </p>
                </CatalogNotice>
              ) : null}
              {sourceIssueEntryCount > 0 ? (
                <CatalogNotice>
                  <p>还有 {sourceIssueEntryCount} 条证据绑定的文件无法参与装册。</p>
                  <p className="mt-1">请重新绑定 PDF/JPG/JPEG/PNG；DOCX 需要先转换为 PDF。</p>
                  <div className="mt-1 space-y-0.5">
                    {sourceIssues.slice(0, 8).map((issue) => (
                      <p key={`${issue.filePath}:${issue.reason}`} className="break-all font-mono text-[10px]">{issue.filePath}：{issue.reason}</p>
                    ))}
                  </div>
                </CatalogNotice>
              ) : null}
              {error ? (
                <div className="rounded-[16px] border border-destructive/20 bg-destructive/5 px-3.5 py-3 text-xs leading-5 text-destructive">{error}</div>
              ) : null}
            </div>
          ) : null}

          <section className="overflow-hidden rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] shadow-[0_1px_2px_rgb(31_38_33_/_3%)]">
            <div className="flex min-w-0 items-center justify-between gap-3 border-b border-[var(--skill-border)] px-4 py-3">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold">PDF 预览</h2>
                <p className="mt-0.5 truncate text-[11px] text-[var(--skill-muted-foreground)]">
                  {catalogPdfPath ? getFileName(catalogPdfPath) : "生成后在此检查目录内容与页码"}
                </p>
              </div>
              {catalogPdfPath ? (
                <div className="flex shrink-0 items-center gap-2">
                  <Badge variant="muted" size="xs">{catalogPdfPages} 页</Badge>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] px-3 text-[11px] shadow-none"
                    onClick={handleOpenInWorkspace}
                  >
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                    新窗口打开
                  </Button>
                </div>
              ) : null}
            </div>
            <div className="h-[min(68vh,760px)] min-h-[460px]">
              {catalogPdfPath ? (
                <SafePdfPreview
                  filePath={catalogPdfPath}
                  fileName={getFileName(catalogPdfPath)}
                  title="证据目录 PDF 预览"
                  version={previewVersion}
                  className="rounded-b-[22px]"
                />
              ) : (
                <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                  <div className="flex size-11 items-center justify-center rounded-2xl bg-[var(--skill-muted)] text-[var(--skill-muted-foreground)]">
                    <FileText className="size-5" aria-hidden="true" />
                  </div>
                  <h3 className="mt-3 text-sm font-semibold">还没有目录 PDF</h3>
                  <p className="mt-1 text-xs leading-5 text-[var(--skill-muted-foreground)]">完成证据表复核后，点击“生成目录 PDF”。</p>
                </div>
              )}
            </div>
          </section>

          <footer className="px-1 pb-2 text-[11px] leading-5 text-[var(--skill-muted-foreground)]">
            装册页码会根据已绑定的可装册文件自动计算，无需预先填写；已有手工覆盖值仍会保留。
          </footer>
        </div>
      </ScrollArea>
    </>
  )
}

function CatalogStat({ label, value, warning = false }: { label: string; value: React.ReactNode; warning?: boolean }) {
  return (
    <div className="rounded-[16px] border border-[var(--skill-border)] bg-[#EEEEEA] px-3.5 py-2.5 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] dark:bg-[var(--skill-muted)]">
      <p className="text-[10px] text-[var(--skill-muted-foreground)]">{label}</p>
      <p className={cn("mt-1 text-lg font-semibold tabular-nums", warning && "text-amber-700 dark:text-amber-300")}>{value}</p>
    </div>
  )
}

function CatalogNotice({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 rounded-[16px] border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs leading-5 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/20 dark:text-amber-300">
      <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  )
}
