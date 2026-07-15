import { useEffect, useMemo, useState } from "react"
import { save as saveDialog } from "@tauri-apps/plugin-dialog"
import { Download, RefreshCw, Save as SaveIcon, TriangleAlert } from "lucide-react"
import { buildEvidenceCatalogPdf, getPdfPageCount } from "@/commands/documents"
import { copyFile, fileExists, readFile, writeFile } from "@/commands/fs"
import { SafePdfPreview } from "@/components/editor/safe-pdf-preview"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  buildEvidenceCatalogSignature,
  countEvidenceCatalogEntries,
  countEvidenceCatalogMissingPages,
  getEvidenceCatalogPdfPath,
  getEvidenceCatalogSignaturePath,
} from "@/lib/evidence-catalog"
import { cn } from "@/lib/utils"
import {
  analyzeEvidenceSources,
  getEvidenceSourceIssues,
  type EvidenceSourceIssue,
} from "@/lib/evidence-pagination"
import { listOcrCandidates } from "@/lib/ocr-cache"
import { getFileName, joinPath } from "@/lib/path-utils"
import { showErrorToast, showToast } from "@/stores/toast-store"
import { createAppError, toAppError } from "@/lib/app-error"
import type { EvidenceBook } from "@/types/evidence"

interface EvidenceBookCatalogProps {
  book: EvidenceBook
  casePath: string
}

interface CatalogSignatureRecord {
  signature: string
  generatedAt: string
}

function formatDateStamp() {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, "0")
  const day = String(now.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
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

export function EvidenceBookCatalog({ book, casePath }: EvidenceBookCatalogProps) {
  const [catalogPdfPath, setCatalogPdfPath] = useState<string | null>(null)
  const [catalogPdfPages, setCatalogPdfPages] = useState(0)
  const [loading, setLoading] = useState(true)
  const [building, setBuilding] = useState(false)
  const [savingTarget, setSavingTarget] = useState<"exports" | "save-as" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [previewVersion, setPreviewVersion] = useState(0)
  const [builtSignature, setBuiltSignature] = useState<string | null>(null)
  const [sourceIssues, setSourceIssues] = useState<EvidenceSourceIssue[]>([])

  const totalEntries = useMemo(() => countEvidenceCatalogEntries(book), [book])
  const missingPageEntries = useMemo(() => countEvidenceCatalogMissingPages(book), [book])
  const currentSignature = useMemo(() => buildEvidenceCatalogSignature(book), [book])
  const previewNeedsRefresh = Boolean(catalogPdfPath && builtSignature && builtSignature !== currentSignature)
  const exportBaseName = `evidence-book-catalog-${formatDateStamp()}`

  async function loadSourceIssues() {
    const evidenceDir = joinPath(casePath, "evidence")
    const availablePaths = (
      await listOcrCandidates(evidenceDir, casePath).catch(() => [])
    ).map((entry) => entry.relativePath)
    return getEvidenceSourceIssues(analyzeEvidenceSources(book, availablePaths))
  }

  useEffect(() => {
    if (totalEntries === 0) {
      setCatalogPdfPath(null)
      setCatalogPdfPages(0)
      setBuiltSignature(null)
      setSourceIssues([])
      setError(null)
      setLoading(false)
      return
    }

    let cancelled = false

    async function loadSnapshot() {
      setLoading(true)
      setError(null)

      try {
        const pdfPath = getEvidenceCatalogPdfPath(casePath)
        const signaturePath = getEvidenceCatalogSignaturePath(casePath)
        const exists = await fileExists(pdfPath)
        const [pages, savedSignature, nextSourceIssues] = await Promise.all([
          exists ? getPdfPageCount(pdfPath).catch(() => 0) : Promise.resolve(0),
          readCatalogSignature(signaturePath),
          loadSourceIssues(),
        ])

        if (cancelled) {
          return
        }

        setCatalogPdfPath(exists ? pdfPath : null)
        setCatalogPdfPages(pages)
        setBuiltSignature(savedSignature)
        setSourceIssues(nextSourceIssues)
        setPreviewVersion(Date.now())
      } catch (loadError) {
        if (cancelled) {
          return
        }

        setCatalogPdfPath(null)
        setCatalogPdfPages(0)
        setBuiltSignature(null)
        setSourceIssues([])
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
  }, [casePath, currentSignature, totalEntries])

  async function handleBuildCatalog() {
    if (building || totalEntries === 0) {
      return
    }

    setBuilding(true)
    setError(null)
    try {
      const nextSourceIssues = await loadSourceIssues()
      setSourceIssues(nextSourceIssues)
      if (nextSourceIssues.length > 0) {
        const issueDetails = nextSourceIssues
          .slice(0, 8)
          .map((issue) => `${issue.filePath}（${issue.reason}）`)
        throw createAppError("FILE_IO", "证据目录预检未通过，未生成目录 PDF。", {
          hint: issueDetails.join("；"),
        })
      }
      const outputPath = getEvidenceCatalogPdfPath(casePath)
      const signaturePath = getEvidenceCatalogSignaturePath(casePath)
      const result = await buildEvidenceCatalogPdf(book, outputPath)
      await writeFile(
        signaturePath,
        JSON.stringify(
          {
            signature: currentSignature,
            generatedAt: new Date().toISOString(),
          } satisfies CatalogSignatureRecord,
          null,
          2,
        ),
      )

      setCatalogPdfPath(result.outputPath)
      setCatalogPdfPages(result.totalPages)
      setBuiltSignature(currentSignature)
      setPreviewVersion(Date.now())
      showToast(`目录 PDF 已生成，共 ${result.totalPages} 页。`, "success")
    } catch (buildError) {
      const appError = toAppError(buildError)
      if (appError.code !== "ABORTED") {
        setError(appError.hint ? `${appError.detail}（${appError.hint}）` : appError.detail)
        showErrorToast(buildError, { operation: "生成目录" })
      }
    } finally {
      setBuilding(false)
    }
  }

  async function handleExportToExports() {
    if (!catalogPdfPath) {
      showToast("请先生成目录 PDF。", "info")
      return
    }

    setSavingTarget("exports")
    try {
      const destination = await resolveUniqueExportPath(casePath, exportBaseName)
      await copyFile(catalogPdfPath, destination)
      showToast(`已导出到 ${destination}`, "success")
    } catch (saveError) {
      showErrorToast(saveError, { operation: "导出" })
    } finally {
      setSavingTarget(null)
    }
  }

  async function handleSaveAs() {
    if (!catalogPdfPath) {
      showToast("请先生成目录 PDF。", "info")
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

      await copyFile(catalogPdfPath, destination)
      showToast(`已另存为 ${destination}`, "success")
    } catch (saveError) {
      showErrorToast(saveError, { operation: "另存为" })
    } finally {
      setSavingTarget(null)
    }
  }

  return (
    <div className="h-full overflow-y-auto p-8">
      <div className="rounded-2xl border bg-card shadow-sm">
        <div className="border-b px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2">
              <div>
                <h2 className="text-lg font-semibold">证据目录</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  目录 PDF 独立预览、独立分页，不与正文合并。
                </p>
              </div>
              <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                <Badge variant="muted" size="md">证据组 {book.groups.length}</Badge>
                <Badge variant="muted" size="md">目录条目 {totalEntries}</Badge>
                <Badge variant="muted" size="md">待回填页码 {missingPageEntries}</Badge>
                <Badge variant="muted" size="md">目录 PDF {catalogPdfPages}</Badge>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleBuildCatalog()}
                disabled={loading || building || totalEntries === 0}
              >
                <RefreshCw className={cn("h-4 w-4", building && "animate-spin")} />
                {building ? "生成中..." : "生成目录 PDF"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleExportToExports()}
                disabled={!catalogPdfPath || loading || building || savingTarget !== null}
              >
                <Download className="h-4 w-4" />
                {savingTarget === "exports" ? "导出中..." : "导出到 exports"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleSaveAs()}
                disabled={!catalogPdfPath || loading || building || savingTarget !== null}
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
                <div>证据表内容或页码已变化，请重新生成目录 PDF。</div>
              </div>
            ) : null}

            {missingPageEntries > 0 ? (
              <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="space-y-1">
                  <div>当前有 {missingPageEntries} 条目录项尚未回填正文页码，生成后会在页码列留空。</div>
                  <div className="text-xs text-amber-700">
                    目录页脚页码与正文页脚页码彼此独立；目录表内的页码列仍然引用正文页码。
                  </div>
                </div>
              </div>
            ) : null}

            {sourceIssues.length > 0 ? (
              <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="space-y-1">
                  <div>有 {sourceIssues.length} 个已绑定文件未通过目录预检。</div>
                  {sourceIssues.slice(0, 8).map((issue) => (
                    <div key={`${issue.filePath}:${issue.reason}`} className="break-all text-xs text-amber-700">
                      {issue.filePath}：{issue.reason}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {error ? (
              <div className="rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">
                {error}
              </div>
            ) : null}
          </div>
        </div>

        <div className="h-[72vh]">
          {catalogPdfPath ? (
            <SafePdfPreview
              filePath={catalogPdfPath}
              fileName={getFileName(catalogPdfPath)}
              title="证据目录 PDF 预览"
              version={previewVersion}
              className="rounded-b-2xl"
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
              <TriangleAlert className="h-10 w-10 text-muted-foreground/40" />
              <p>当前还没有证据目录 PDF。</p>
              <p>点击上方“生成目录 PDF”后，会在这里预览最新结果。</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
