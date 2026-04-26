import { useEffect, useMemo, useState } from "react"
import { CheckCircle2, Loader2, RefreshCw, ScanText, TriangleAlert } from "lucide-react"
import { listDirectory } from "@/commands/fs"
import { EvidenceBookProgress } from "@/components/evidence/evidence-book-progress"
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
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { relativePath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { useOcrCacheStore, type OcrCachePhase } from "@/stores/ocr-cache-store"
import { showToast } from "@/stores/toast-store"
import type { OcrProcessingMode } from "@/stores/evidence-book-store"
import type { FileNode } from "@/types/case"

interface DirectoryOption {
  label: string
  summaryLabel: string
  value: string
}

function buildTargetDirLabel(casePath: string, targetDir: string) {
  const pathLabel = relativePath(casePath, targetDir)
  if (!pathLabel) {
    return "根目录"
  }

  return `${pathLabel}/`
}

function collectDirectoryOptions(
  casePath: string,
  nodes: FileNode[],
  depth = 1,
): DirectoryOption[] {
  if (depth > 2) {
    return []
  }

  const directories = nodes
    .filter((node) => node.is_dir)
    .sort((left, right) => left.name.localeCompare(right.name, "zh-CN"))

  return directories.flatMap((directory) => {
    const nextRelativePath = relativePath(casePath, directory.path) ?? directory.name
    const segments = nextRelativePath.split("/").filter(Boolean)
    const option: DirectoryOption = {
      label:
        segments.length >= 2
          ? `${segments[segments.length - 2]} / ${segments[segments.length - 1]}`
          : directory.name,
      summaryLabel: segments.length > 0 ? `${segments.join(" / ")}/` : `${directory.name}/`,
      value: directory.path,
    }

    if (!directory.children?.length || depth >= 2) {
      return [option]
    }

    return [option, ...collectDirectoryOptions(casePath, directory.children, depth + 1)]
  })
}

function getPhaseBadge(phase: OcrCachePhase) {
  switch (phase) {
    case "processing":
      return { label: "整理中", variant: "pending" as const }
    case "scanning":
      return { label: "扫描中", variant: "warning" as const }
    case "done":
      return { label: "已完成", variant: "success" as const }
    case "error":
      return { label: "异常", variant: "destructive" as const }
    case "idle":
    default:
      return { label: "待整理", variant: "muted" as const }
  }
}

function EmptyCaseState() {
  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="max-w-md space-y-3 text-center">
        <h2 className="text-xl font-semibold">未打开案件</h2>
        <p className="text-sm text-muted-foreground">请先打开案件，再执行 OCR 文档预处理。</p>
      </div>
    </div>
  )
}

export function OcrCachePanel() {
  const currentCase = useAppStore((state) => state.currentCase)
  const phase = useOcrCacheStore((state) => state.phase)
  const targetDir = useOcrCacheStore((state) => state.targetDir)
  const progress = useOcrCacheStore((state) => state.progress)
  const error = useOcrCacheStore((state) => state.error)
  const totalFiles = useOcrCacheStore((state) => state.totalFiles)
  const incrementalFiles = useOcrCacheStore((state) => state.incrementalFiles)
  const staleCacheFiles = useOcrCacheStore((state) => state.staleCacheFiles)
  const initializeForCase = useOcrCacheStore((state) => state.initializeForCase)
  const setTargetDir = useOcrCacheStore((state) => state.setTargetDir)
  const scanDir = useOcrCacheStore((state) => state.scanDir)
  const clearCacheForDir = useOcrCacheStore((state) => state.clearCacheForDir)
  const clearInvalidCacheForDir = useOcrCacheStore((state) => state.clearInvalidCacheForDir)
  const startOcr = useOcrCacheStore((state) => state.startOcr)
  const cancelOcr = useOcrCacheStore((state) => state.cancelOcr)
  const reset = useOcrCacheStore((state) => state.reset)

  const [directoryOptions, setDirectoryOptions] = useState<DirectoryOption[]>([])
  const [directoryOptionsLoading, setDirectoryOptionsLoading] = useState(false)
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false)
  const [clearInvalidConfirmOpen, setClearInvalidConfirmOpen] = useState(false)

  const casePath = currentCase?.path ?? ""
  const selectedTargetDir = casePath ? targetDir || casePath : ""
  const effectiveProgress = progress ?? {
    done: 0,
    total: 0,
    currentFile: "",
    failures: [],
  }
  const successCount = Math.max(0, effectiveProgress.total - effectiveProgress.failures.length)
  const selectedOption = directoryOptions.find((option) => option.value === selectedTargetDir)
  const isScanning = phase === "scanning"
  const canStart = Boolean(casePath) && Boolean(selectedTargetDir) && !directoryOptionsLoading
  const canStartFull = canStart && !isScanning && totalFiles > 0
  const canStartIncremental = canStartFull && incrementalFiles > 0
  const cachedCount = Math.max(0, totalFiles - incrementalFiles)
  const phaseBadge = getPhaseBadge(phase)

  useEffect(() => {
    if (!casePath) {
      reset()
      setDirectoryOptions([])
      return
    }

    let cancelled = false

    initializeForCase(casePath)
    setDirectoryOptionsLoading(true)

    listDirectory(casePath)
      .then((entries) => {
        if (cancelled) {
          return
        }

        setDirectoryOptions([
          { label: "全部材料（根目录）", summaryLabel: "根目录", value: casePath },
          ...collectDirectoryOptions(casePath, entries),
        ])
      })
      .catch(() => {
        if (!cancelled) {
          setDirectoryOptions([
            { label: "全部材料（根目录）", summaryLabel: "根目录", value: casePath },
          ])
        }
      })
      .finally(() => {
        if (!cancelled) {
          setDirectoryOptionsLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [casePath, initializeForCase, reset])

  useEffect(() => {
    if (!casePath || !selectedTargetDir) {
      return
    }

    void scanDir(casePath, selectedTargetDir)
  }, [casePath, scanDir, selectedTargetDir])

  const directorySummary = useMemo(() => {
    if (!casePath || !selectedTargetDir) {
      return ""
    }

    return buildTargetDirLabel(casePath, selectedTargetDir)
  }, [casePath, selectedTargetDir])

  if (!currentCase) {
    return <EmptyCaseState />
  }

  async function handleStartOcr(mode: OcrProcessingMode) {
    if (isScanning) {
      showToast("目录统计尚未完成，请稍候。", "info")
      return
    }

    if (totalFiles === 0) {
      showToast("所选目录中没有可进行 OCR 的 PDF、DOCX、XLSX 或图片文件。", "error")
      return
    }

    if (mode === "incremental" && incrementalFiles === 0) {
      showToast("当前没有待整理的新文件，如需重跑请选择全量整理。", "info")
      return
    }

    await startOcr(casePath, mode)
  }

  async function handleClearCache() {
    if (!currentCase) {
      return
    }

    try {
      if (
        !window.confirm(
          `请再次确认：这会清除「${selectedOption?.summaryLabel ?? directorySummary}」目录下 ${cachedCount} 个已缓存文件，下次预处理将重新 OCR。`,
        )
      ) {
        return
      }
      const result = await clearCacheForDir(currentCase.path)
      setClearConfirmOpen(false)
      showToast(`已清除 ${result.deletedCount} 个 OCR 缓存文件。`, "success")
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error")
    }
  }

  async function handleClearInvalidCache() {
    if (!currentCase) {
      return
    }

    try {
      if (
        !window.confirm(
          `请再次确认：这会清除「${selectedOption?.summaryLabel ?? directorySummary}」目录下 ${staleCacheFiles} 个无效缓存文件。对应源文件已经不存在。`,
        )
      ) {
        return
      }
      const result = await clearInvalidCacheForDir(currentCase.path)
      setClearInvalidConfirmOpen(false)
      showToast(`已清除 ${result.deletedCount} 个无效 OCR 缓存文件。`, "success")
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error")
    }
  }

  function handleRetry() {
    void scanDir(casePath, selectedTargetDir)
  }

  if (phase === "processing") {
    return (
      <EvidenceBookProgress
        type="ocr"
        done={effectiveProgress.done}
        total={effectiveProgress.total}
        current={effectiveProgress.currentFile}
        onCancel={cancelOcr}
      />
    )
  }

  return (
    <div className="h-full overflow-y-auto p-8">
      <AlertDialog open={clearConfirmOpen} onOpenChange={setClearConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>清除 OCR 缓存</AlertDialogTitle>
            <AlertDialogDescription>
              即将清除「{selectedOption?.summaryLabel ?? directorySummary}」目录下 {cachedCount} 个已缓存文件。
              清除后下次预处理将重新 OCR 所有文件。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleClearCache()}>
              确认清除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={clearInvalidConfirmOpen} onOpenChange={setClearInvalidConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>清除无效 OCR 缓存</AlertDialogTitle>
            <AlertDialogDescription>
              即将清除「{selectedOption?.summaryLabel ?? directorySummary}」目录下 {staleCacheFiles} 个无效缓存文件。
              这些缓存对应的源文件已经不存在，建议清理以释放空间并避免误读旧 OCR 文本。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleClearInvalidCache()}>
              确认清除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
        <div className="rounded-2xl border bg-card p-6 shadow-sm">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <ScanText className="h-6 w-6" />
            </div>
            <div className="space-y-2">
              <h1 className="text-3xl font-semibold tracking-tight">OCR 文档预处理</h1>
              <p className="text-sm text-muted-foreground">
                选择案件内的目标目录，为其中可识别文档预先生成全局 OCR 缓存。
              </p>
              <div className="flex items-center gap-2 pt-1">
                <Badge variant={phaseBadge.variant}>{phaseBadge.label}</Badge>
                {isScanning && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
              </div>
            </div>
          </div>
        </div>

        {phase === "done" && (
          <div className="rounded-2xl border bg-card p-6 shadow-sm">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div className="space-y-2">
                <h2 className="text-2xl font-semibold tracking-tight">整理完成</h2>
                <p className="text-sm text-muted-foreground">处理目录：{directorySummary}</p>
                <p className="text-sm text-muted-foreground">
                  成功：{successCount} 个文件 / 失败：{effectiveProgress.failures.length} 个文件
                </p>
              </div>
            </div>
          </div>
        )}

        {phase === "error" && (
          <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-6 shadow-sm">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
                <TriangleAlert className="h-6 w-6" />
              </div>
              <div className="space-y-2">
                <h2 className="text-2xl font-semibold tracking-tight">处理失败</h2>
                <p className="text-sm text-muted-foreground">{error ?? "OCR 预处理执行失败。"}</p>
              </div>
            </div>
          </div>
        )}

        <div className="space-y-5 rounded-2xl border bg-card p-6 shadow-sm">
          <div className="space-y-2">
            <Label htmlFor="ocr-target-dir">选择要预处理的目录</Label>
            <Select value={selectedTargetDir} onValueChange={setTargetDir}>
              <SelectTrigger id="ocr-target-dir" className="w-full" disabled={directoryOptionsLoading}>
                <SelectValue placeholder="请选择目录">
                  {selectedOption?.summaryLabel ?? "请选择目录"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {directoryOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="text-xs text-muted-foreground">
              可选择到案件根目录下二级目录，例如 `materials / xxx/`，不显示绝对路径。
            </div>
          </div>

          <div className="rounded-xl bg-muted/40 p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-xs text-muted-foreground">当前目标</div>
                <div className="mt-1 text-sm font-medium text-foreground">
                  {selectedOption?.summaryLabel ?? directorySummary}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {(cachedCount > 0 && phase === "idle") && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setClearConfirmOpen(true)}
                  >
                    清除缓存
                  </Button>
                )}
                {(staleCacheFiles > 0 && phase === "idle") && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setClearInvalidConfirmOpen(true)}
                  >
                    清除无效缓存
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void scanDir(casePath, selectedTargetDir)}
                  disabled={isScanning}
                >
                  <RefreshCw className={`h-4 w-4 ${isScanning ? "animate-spin" : ""}`} />
                  刷新统计
                </Button>
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl border bg-card p-4">
              <div className="text-xs text-muted-foreground">支持文件</div>
              <div className="mt-2 text-2xl font-semibold text-foreground">{totalFiles}</div>
            </div>
            <div className="rounded-xl border bg-card p-4">
              <div className="text-xs text-muted-foreground">已缓存</div>
              <div className="mt-2 text-2xl font-semibold text-foreground">{cachedCount}</div>
            </div>
            <div className="rounded-xl border bg-card p-4">
              <div className="text-xs text-muted-foreground">待整理</div>
              <div className="mt-2 text-2xl font-semibold text-foreground">{incrementalFiles}</div>
            </div>
            <div className="rounded-xl border bg-card p-4">
              <div className="text-xs text-muted-foreground">无效缓存</div>
              <div className="mt-2 text-2xl font-semibold text-foreground">{staleCacheFiles}</div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => void handleStartOcr("full")}
              disabled={!canStartFull}
              className="rounded-xl border bg-card p-4 text-left transition-colors hover:border-primary hover:bg-primary/5 disabled:cursor-not-allowed disabled:border-border disabled:bg-muted/20 disabled:opacity-60"
            >
              <div className="font-medium text-foreground">全量整理</div>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                重新整理当前目录内全部支持文件，适合 OCR 配置变化或需要整体重跑时使用。
              </p>
              <div className="mt-3 text-xs text-muted-foreground">本次将整理 {totalFiles} 个文件</div>
            </button>

            <button
              type="button"
              onClick={() => void handleStartOcr("incremental")}
              disabled={!canStartIncremental}
              className="rounded-xl border bg-card p-4 text-left transition-colors hover:border-primary hover:bg-primary/5 disabled:cursor-not-allowed disabled:border-border disabled:bg-muted/20 disabled:opacity-60"
            >
              <div className="font-medium text-foreground">增量整理</div>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                只整理还没有缓存结果的新文件或补充文件，不覆盖已有 OCR 缓存。
              </p>
              <div className="mt-3 text-xs text-muted-foreground">
                {incrementalFiles > 0
                  ? `当前有 ${incrementalFiles} 个待整理文件`
                  : "当前没有待整理文件，如需重跑请选择全量整理"}
              </div>
            </button>
          </div>

          {phase === "error" && (
            <div className="flex justify-end">
              <Button type="button" variant="outline" onClick={handleRetry}>
                重试统计
              </Button>
            </div>
          )}

          {phase === "done" && effectiveProgress.failures.length > 0 && (
            <div className="rounded-2xl border bg-card p-6 shadow-sm">
              <details>
                <summary className="cursor-pointer text-sm font-medium text-foreground">
                  失败详情
                </summary>
                <div className="mt-4 space-y-3">
                  {effectiveProgress.failures.map((failure) => (
                    <div key={`${failure.fileName}-${failure.message}`} className="rounded-xl bg-muted/40 p-4">
                      <div className="text-sm font-medium text-foreground">{failure.fileName}</div>
                      <div className="mt-1 text-sm text-muted-foreground">{failure.message}</div>
                    </div>
                  ))}
                </div>
              </details>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
