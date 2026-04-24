import { useEffect, useMemo, useState } from "react"
import { convertFileSrc } from "@tauri-apps/api/core"
import { save as saveDialog } from "@tauri-apps/plugin-dialog"
import { Download, Eye, RefreshCw, Save as SaveIcon, TriangleAlert } from "lucide-react"
import { buildEvidencePrintPdf, getPdfPageCount, type BuildEvidencePrintPdfSkippedFile } from "@/commands/documents"
import { copyFile, fileExists, listDirectory } from "@/commands/fs"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Button } from "@/components/ui/button"
import {
  buildEvidencePagination,
  buildOrderedEvidencePaths,
  collectEvidencePathsFromBook,
  getEvidenceSourceExtension,
  isEvidencePrintablePath,
  isEvidenceSourcePath,
  type EvidencePaginationItem,
} from "@/lib/evidence-pagination"
import { cn } from "@/lib/utils"
import { getFileName, joinPath, normalizePath, relativePath } from "@/lib/path-utils"
import { useEvidenceBookStore } from "@/stores/evidence-book-store"
import { showToast } from "@/stores/toast-store"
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

export function EvidenceBookPages({ book, casePath }: EvidenceBookPagesProps) {
  const setPreviewFile = useEvidenceBookStore((state) => state.setPreviewFile)
  const [items, setItems] = useState<EvidencePaginationItem[]>([])
  const [mergedPdfPath, setMergedPdfPath] = useState<string | null>(null)
  const [mergedPdfPages, setMergedPdfPages] = useState(0)
  const [buildSkippedFiles, setBuildSkippedFiles] = useState<BuildEvidencePrintPdfSkippedFile[]>([])
  const [loading, setLoading] = useState(true)
  const [building, setBuilding] = useState(false)
  const [savingTarget, setSavingTarget] = useState<"exports" | "save-as" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [previewVersion, setPreviewVersion] = useState(0)

  useEffect(() => {
    let cancelled = false

    async function loadPageOrder() {
      setLoading(true)
      setError(null)

      try {
        const evidenceDir = joinPath(casePath, "evidence")
        const entries = await listDirectory(evidenceDir).catch(() => [])
        const availablePaths = entries
          .filter((entry) => !entry.is_dir && isEvidenceSourcePath(entry.path))
          .map((entry) => normalizePath(`evidence/${entry.name}`))

        const orderedPaths = buildOrderedEvidencePaths(
          collectEvidencePathsFromBook(book),
          availablePaths,
        )

        const pageCounts = Object.fromEntries(
          await Promise.all(
            orderedPaths.map(async (filePath) => [
              filePath,
              await getPdfPageCount(joinPath(casePath, filePath)).catch(() => 1),
            ]),
          ),
        )
        const pagination = buildEvidencePagination(orderedPaths, pageCounts)
        let nextMergedPdfPath: string | null = null
        let nextMergedPdfPages = 0
        const cachedPdfPath = getCachedPrintPdfPath(casePath)

        if (await fileExists(cachedPdfPath)) {
          nextMergedPdfPath = cachedPdfPath
          nextMergedPdfPages = await getPdfPageCount(cachedPdfPath).catch(() => 0)
        }

        if (cancelled) {
          return
        }

        setItems(pagination.items)
        setMergedPdfPath(nextMergedPdfPath)
        setMergedPdfPages(nextMergedPdfPages)
        setBuildSkippedFiles([])
        setPreviewVersion(Date.now())
      } catch (loadError) {
        if (cancelled) {
          return
        }

        setItems([])
        setMergedPdfPath(null)
        setMergedPdfPages(0)
        setBuildSkippedFiles([])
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
  }, [book, casePath])

  const unsupportedFiles = useMemo(
    () =>
      items
        .filter((item) => !isEvidencePrintablePath(item.filePath))
        .map((item) => ({
          path: joinPath(casePath, item.filePath),
          reason: "暂不支持该类型直接装册。",
        })),
    [casePath, items],
  )
  const skippedFiles = useMemo(
    () => [...unsupportedFiles, ...buildSkippedFiles],
    [buildSkippedFiles, unsupportedFiles],
  )

  const skippedPathSet = useMemo(
    () =>
      new Set(
        skippedFiles
          .map((file) => relativePath(casePath, file.path))
          .filter((filePath): filePath is string => Boolean(filePath)),
      ),
    [casePath, skippedFiles],
  )
  const printableCount = useMemo(
    () => items.filter((item) => isEvidencePrintablePath(item.filePath)).length,
    [items],
  )
  const mergedPdfSrc = mergedPdfPath ? `${convertFileSrc(mergedPdfPath)}?v=${previewVersion}` : null
  const orderedTotalPages = items.length > 0 ? (items[items.length - 1]?.endPage ?? 0) : 0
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
      const buildResult = await buildEvidencePrintPdf(
        items.map((item) => joinPath(casePath, item.filePath)),
        getCachedPrintPdfPath(casePath),
      )
      setMergedPdfPath(buildResult.outputPath)
      setMergedPdfPages(buildResult.totalPages)
      setBuildSkippedFiles(buildResult.skippedFiles)
      setPreviewVersion(Date.now())
      showToast(`装册 PDF 已生成，共 ${buildResult.totalPages} 页。`, "success")
    } catch (buildError) {
      const message = buildError instanceof Error ? buildError.message : String(buildError)
      setError(message)
      showToast(message, "error")
    } finally {
      setBuilding(false)
    }
  }

  async function handleExportToExports() {
    if (!mergedPdfPath) {
      showToast("请先手动生成装册 PDF。", "info")
      return
    }

    setSavingTarget("exports")
    try {
      const destination = await resolveUniqueExportPath(casePath, exportBaseName)
      await copyFile(mergedPdfPath, destination)
      showToast(`已导出到 ${destination}`, "success")
    } catch (saveError) {
      showToast(`导出失败：${saveError instanceof Error ? saveError.message : String(saveError)}`, "error")
    } finally {
      setSavingTarget(null)
    }
  }

  async function handleSaveAs() {
    if (!mergedPdfPath) {
      showToast("请先手动生成装册 PDF。", "info")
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
      showToast(`另存为失败：${saveError instanceof Error ? saveError.message : String(saveError)}`, "error")
    } finally {
      setSavingTarget(null)
    }
  }

  function previewSourceFile(filePath: string) {
    setPreviewFile(joinPath(casePath, filePath))
  }

  return (
    <div className="h-full">
      <ScrollArea className="h-full">
        <div className="flex w-full flex-col gap-8 p-8">
          <div className="rounded-2xl border bg-card p-6 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-2">
                <h1 className="text-3xl font-semibold tracking-tight">页码装册</h1>
                <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
                  <span>源文件 {items.length}</span>
                  <span>顺序页数 {orderedTotalPages}</span>
                  <span>可装册 {printableCount}</span>
                  <span>装册 PDF {mergedPdfPages}</span>
                </div>
                <p className="text-sm text-muted-foreground">
                  进入页面只展示当前顺序；装册 PDF 仅在你手动点击生成后更新。
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleBuildPdf()}
                  disabled={loading || building}
                >
                  <RefreshCw className={cn("h-4 w-4", building && "animate-spin")} />
                  {building ? "生成中..." : mergedPdfPath ? "刷新装册 PDF" : "生成装册 PDF"}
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

            {skippedFiles.length > 0 ? (
              <div className="mt-4 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="space-y-1">
                  <div>有 {skippedFiles.length} 个文件未进入装册 PDF，已在左侧列表标记。</div>
                  <div className="text-xs text-amber-700">
                    常见原因：DOCX 暂不支持直接装册，或原文件本身损坏。
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          {!loading && error ? (
            <div className="rounded-2xl border border-destructive/30 bg-destructive/5 px-5 py-4 text-sm text-destructive">
              {error}
            </div>
          ) : null}

          {loading ? (
            <div className="rounded-2xl border bg-card p-10 text-center text-sm text-muted-foreground shadow-sm">
              正在读取页码顺序...
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-2xl border bg-card p-10 text-center text-sm text-muted-foreground shadow-sm">
              evidence/ 目录里还没有可参与页码计算的文件。
            </div>
          ) : (
            <div className="grid min-h-[72vh] gap-6 xl:grid-cols-[420px_minmax(0,1fr)]">
              <section className="min-h-0 rounded-2xl border bg-card shadow-sm">
                <div className="border-b px-5 py-4">
                  <h2 className="text-lg font-semibold">装册顺序</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    点击任一文件可在右侧预览栏打开原件。
                  </p>
                </div>
                <div className="max-h-[72vh] overflow-y-auto p-3">
                  <div className="space-y-2">
                    {items.map((item) => {
                      const isSkipped = skippedPathSet.has(item.filePath)

                      return (
                        <button
                          key={item.filePath}
                          type="button"
                          onClick={() => previewSourceFile(item.filePath)}
                          className={cn(
                            "w-full rounded-xl border px-4 py-3 text-left transition-colors hover:border-primary/40 hover:bg-muted/20",
                            isSkipped && "border-amber-300 bg-amber-50/70",
                          )}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="truncate font-medium text-foreground">
                                {getFileName(item.filePath)}
                              </div>
                              <div className="mt-1 text-xs text-muted-foreground">{item.filePath}</div>
                            </div>
                            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                              {formatFileKind(item.filePath)}
                            </span>
                          </div>

                          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-primary">
                              页码 {formatPageRange(item)}
                            </span>
                            <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">
                              {item.pageCount} 页
                            </span>
                            <span
                              className={cn(
                                "rounded-full px-2 py-0.5",
                                isSkipped
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-emerald-100 text-emerald-700",
                              )}
                            >
                              {isSkipped ? "未装册" : "已装册"}
                            </span>
                          </div>

                          <div className="mt-3 flex items-center gap-1 text-xs text-muted-foreground">
                            <Eye className="h-3.5 w-3.5" />
                            打开原件预览
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>
              </section>

              <section className="min-h-0 rounded-2xl border bg-card shadow-sm">
                <div className="flex items-center justify-between border-b px-5 py-4">
                  <div>
                    <h2 className="text-lg font-semibold">装册 PDF 预览</h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      当前预览文件：{mergedPdfPath ? getFileName(mergedPdfPath) : "尚未生成"}
                    </p>
                  </div>
                  <div className="text-xs text-muted-foreground">手动生成后可导出或另存为</div>
                </div>

                <div className="h-[72vh]">
                  {mergedPdfSrc ? (
                    <object
                      key={mergedPdfSrc}
                      data={mergedPdfSrc}
                      type="application/pdf"
                      className="h-full w-full rounded-b-2xl"
                      title="装册 PDF 预览"
                    >
                      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                        <TriangleAlert className="h-10 w-10 text-muted-foreground/40" />
                        <p className="text-sm font-medium">浏览器无法内嵌预览该 PDF</p>
                        <p className="text-sm text-muted-foreground">请使用上方“导出到 exports”或“另存为”。</p>
                      </div>
                    </object>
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
