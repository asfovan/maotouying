import { useEffect, useMemo, useState } from "react"
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Folder,
  Loader2,
  RefreshCw,
  ScanText,
  TriangleAlert,
} from "lucide-react"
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
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import { basename, joinPath, relativePath } from "@/lib/path-utils"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import { useOcrCacheStore, type OcrCachePhase } from "@/stores/ocr-cache-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import type { OcrProcessingMode } from "@/stores/evidence-book-store"
import type { FileNode } from "@/types/case"

interface DirectoryOption {
  label: string
  value: string
}

interface DirectoryGroup extends DirectoryOption {
  children: DirectoryOption[]
}

interface DirectoryTreeNode {
  key: string
  name: string
  path: string
  relativePath: string
  children: DirectoryTreeNode[]
}

function buildTargetDirLabel(casePath: string, targetDir: string) {
  const pathLabel = relativePath(casePath, targetDir)
  if (!pathLabel) {
    return "案件根目录"
  }

  return `${basename(targetDir)}/`
}

function collectDirectoryGroups(nodes: FileNode[]): DirectoryGroup[] {
  return nodes
    .filter((node) => node.is_dir)
    .sort((left, right) => left.name.localeCompare(right.name, "zh-CN"))
    .map((directory) => ({
      label: directory.name,
      value: directory.path,
      children: (directory.children ?? [])
        .filter((child) => child.is_dir)
        .sort((left, right) => left.name.localeCompare(right.name, "zh-CN"))
        .map((child) => ({
          label: child.name,
          value: child.path,
        })),
    }))
}

function buildDirectoryTree(casePath: string, nodes: FileNode[]): DirectoryTreeNode[] {
  return nodes
    .filter((node) => node.is_dir)
    .sort((left, right) => left.name.localeCompare(right.name, "zh-CN"))
    .map((directory) => ({
      key: directory.path,
      name: directory.name,
      path: directory.path,
      relativePath: relativePath(casePath, directory.path) ?? directory.name,
      children: buildDirectoryTree(casePath, directory.children ?? []),
    }))
}

function collectDirectoryValues(nodes: DirectoryTreeNode[]): string[] {
  return nodes.flatMap((node) => [node.path, ...collectDirectoryValues(node.children)])
}

function findAncestorKeys(nodes: DirectoryTreeNode[], targetPath: string): string[] {
  for (const node of nodes) {
    if (node.path === targetPath) {
      return []
    }

    const childMatch = findAncestorKeys(node.children, targetPath)
    if (childMatch.length > 0 || node.children.some((child) => child.path === targetPath)) {
      return [node.key, ...childMatch]
    }
  }

  return []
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

function DirectoryPickerTreeItem({
  node,
  depth,
  expandedKeys,
  selectedPath,
  onToggle,
  onSelect,
}: {
  node: DirectoryTreeNode
  depth: number
  expandedKeys: Set<string>
  selectedPath: string
  onToggle: (key: string) => void
  onSelect: (path: string) => void
}) {
  const hasChildren = node.children.length > 0
  const isExpanded = expandedKeys.has(node.key)
  const isSelected = selectedPath === node.path
  const paddingLeft = 4 + depth * 16

  return (
    <div>
      <div className="flex items-center gap-1" style={{ paddingLeft }}>
        {hasChildren ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => onToggle(node.key)}
            className="shrink-0"
          >
            {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </Button>
        ) : (
          <span className="block h-7 w-7 shrink-0" aria-hidden="true" />
        )}

        <Button unstyled
          variant="ghost"
          type="button"
          onClick={() => onSelect(node.path)}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-[background-color,color,transform,box-shadow] hover:bg-surface-hover",
            isSelected &&
              "-translate-y-px bg-selected-surface shadow-[0_1px_2px_rgb(37_38_34_/_10%)]",
          )}
        >
          <Folder className="h-4 w-4 shrink-0 text-muted-foreground" />
          <TruncatedTextTooltip
            text={node.name}
            tooltipText={`${node.relativePath.split("/").filter(Boolean).join(" / ")}/`}
            className="min-w-0 flex-1 text-sm font-medium text-foreground"
            tooltipClassName="max-w-md"
            side="right"
            align="start"
          />
        </Button>
      </div>

      {hasChildren && isExpanded ? (
        <div className="mt-0.5 space-y-px">
          {node.children.map((child) => (
            <DirectoryPickerTreeItem
              key={child.key}
              node={child}
              depth={depth + 1}
              expandedKeys={expandedKeys}
              selectedPath={selectedPath}
              onToggle={onToggle}
              onSelect={onSelect}
            />
          ))}
        </div>
      ) : null}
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

  const [directoryGroups, setDirectoryGroups] = useState<DirectoryGroup[]>([])
  const [directoryTree, setDirectoryTree] = useState<DirectoryTreeNode[]>([])
  const [directoryOptionsLoading, setDirectoryOptionsLoading] = useState(false)
  const [directoryPickerOpen, setDirectoryPickerOpen] = useState(false)
  const [expandedDirectoryKeys, setExpandedDirectoryKeys] = useState<Set<string>>(new Set())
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
  const successCount = Math.max(0, effectiveProgress.done - effectiveProgress.failures.length)
  const selectedRelativePath = casePath ? relativePath(casePath, selectedTargetDir) ?? "" : ""
  const selectedSegments = selectedRelativePath.split("/").filter(Boolean)
  const selectedFirstLevelPath = selectedSegments[0] ? joinPath(casePath, selectedSegments[0]) : casePath
  const allDirectoryValues = useMemo(
    () => new Set(casePath ? [casePath, ...collectDirectoryValues(directoryTree)] : []),
    [casePath, directoryTree],
  )
  const isScanning = phase === "scanning"
  const isProcessing = phase === "processing"
  const canStart = Boolean(casePath) && Boolean(selectedTargetDir) && !directoryOptionsLoading
  const canStartFull = canStart && !isScanning && totalFiles > 0
  const canStartIncremental = canStartFull && incrementalFiles > 0
  const cachedCount = Math.max(0, totalFiles - incrementalFiles)
  const phaseBadge = getPhaseBadge(phase)
  const shortcutDirectoryLabel = selectedFirstLevelPath === casePath
    ? "案件根目录"
    : `${basename(selectedFirstLevelPath)}/`
  const targetDisplayLabel = casePath ? buildTargetDirLabel(casePath, selectedTargetDir) : ""

  useEffect(() => {
    if (!casePath) {
      reset()
      setDirectoryGroups([])
      setDirectoryTree([])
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

        setDirectoryGroups(collectDirectoryGroups(entries))
        setDirectoryTree(buildDirectoryTree(casePath, entries))
      })
      .catch(() => {
        if (!cancelled) {
          setDirectoryGroups([])
          setDirectoryTree([])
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
    if (!casePath || directoryOptionsLoading || !selectedTargetDir || isProcessing) {
      return
    }

    if (!allDirectoryValues.has(selectedTargetDir)) {
      setTargetDir(casePath)
    }
  }, [allDirectoryValues, casePath, directoryOptionsLoading, isProcessing, selectedTargetDir, setTargetDir])

  useEffect(() => {
    if (!casePath || !selectedTargetDir || isProcessing) {
      return
    }

    void scanDir(casePath, selectedTargetDir)
  }, [casePath, isProcessing, scanDir, selectedTargetDir])

  useEffect(() => {
    if (!directoryPickerOpen) {
      return
    }

    const nextExpandedKeys = new Set(directoryTree.map((node) => node.key))
    for (const key of findAncestorKeys(directoryTree, selectedTargetDir)) {
      nextExpandedKeys.add(key)
    }
    setExpandedDirectoryKeys(nextExpandedKeys)
  }, [directoryPickerOpen, directoryTree, selectedTargetDir])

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

    try {
      await startOcr(casePath, mode)
    } catch (error) {
      showErrorToast(error)
    }
  }

  async function handleClearCache() {
    if (!currentCase) {
      return
    }

    try {
      if (
        !window.confirm(
          `请再次确认：这会清除「${targetDisplayLabel}」目录下 ${cachedCount} 个已缓存文件，下次预处理将重新 OCR。`,
        )
      ) {
        return
      }
      const result = await clearCacheForDir(currentCase.path)
      setClearConfirmOpen(false)
      showToast(`已清除 ${result.deletedCount} 个 OCR 缓存文件。`, "success")
    } catch (error) {
      showErrorToast(error)
    }
  }

  async function handleClearInvalidCache() {
    if (!currentCase) {
      return
    }

    try {
      if (
        !window.confirm(
          `请再次确认：这会清除「${targetDisplayLabel}」目录下 ${staleCacheFiles} 个无效缓存文件。对应源文件已经不存在。`,
        )
      ) {
        return
      }
      const result = await clearInvalidCacheForDir(currentCase.path)
      setClearInvalidConfirmOpen(false)
      showToast(`已清除 ${result.deletedCount} 个无效 OCR 缓存文件。`, "success")
    } catch (error) {
      showErrorToast(error)
    }
  }

  function handleRetry() {
    void scanDir(casePath, selectedTargetDir)
  }

  function toggleDirectoryExpanded(key: string) {
    setExpandedDirectoryKeys((current) => {
      const next = new Set(current)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }

  function handleSelectDirectory(path: string) {
    setTargetDir(path)
    setDirectoryPickerOpen(false)
  }

  if (isProcessing) {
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
    <div className="h-full overflow-y-auto p-6">
      <AlertDialog open={clearConfirmOpen} onOpenChange={setClearConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>清除 OCR 缓存</AlertDialogTitle>
            <AlertDialogDescription>
              即将清除「{targetDisplayLabel}」目录下 {cachedCount} 个已缓存文件。清除后下次预处理将重新 OCR
              所有文件。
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
              即将清除「{targetDisplayLabel}」目录下 {staleCacheFiles} 个无效缓存文件。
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

      <Dialog open={directoryPickerOpen} onOpenChange={setDirectoryPickerOpen}>
        <DialogContent size="lg" className="gap-0 p-0">
          <DialogHeader className="px-5 pt-5">
            <DialogTitle>选择目录</DialogTitle>
            <DialogDescription>支持任意层级目录，只显示案件内相对层级，不展示绝对路径。</DialogDescription>
          </DialogHeader>

          <DialogBody className="space-y-2 px-4 pb-4">
            <Button unstyled
              variant="ghost"
              type="button"
              onClick={() => handleSelectDirectory(casePath)}
              className={cn(
                "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left transition-[background-color,color,transform,box-shadow] hover:bg-surface-hover",
                selectedTargetDir === casePath &&
                  "-translate-y-px bg-selected-surface shadow-[0_1px_2px_rgb(37_38_34_/_10%)]",
              )}
            >
              <Folder className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="font-medium text-foreground">案件根目录</span>
            </Button>

            <ScrollArea className="max-h-[24rem]">
              <div className="space-y-1">
                {directoryTree.map((node) => (
                  <DirectoryPickerTreeItem
                    key={node.key}
                    node={node}
                    depth={0}
                    expandedKeys={expandedDirectoryKeys}
                    selectedPath={selectedTargetDir}
                    onToggle={toggleDirectoryExpanded}
                    onSelect={handleSelectDirectory}
                  />
                ))}
              </div>
            </ScrollArea>
          </DialogBody>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDirectoryPickerOpen(false)}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
        <div className="rounded-2xl border bg-card p-5 shadow-sm">
          <div className="flex items-start gap-4">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-muted text-emphasis">
              <ScanText className="h-5 w-5" />
            </div>
            <div className="space-y-2">
              <h1 className="text-2xl font-semibold tracking-tight">OCR 文档预处理</h1>
              <p className="text-sm text-muted-foreground">
                选择案件内的目录，为支持文件预先生成 OCR 缓存。
              </p>
              <div className="flex items-center gap-2">
                <Badge variant={phaseBadge.variant}>{phaseBadge.label}</Badge>
                {isScanning && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
              </div>
            </div>
          </div>
        </div>

        {phase === "done" && (
          <div className="rounded-2xl border bg-card p-5 shadow-sm">
            <div className="flex items-start gap-4">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-xl font-semibold tracking-tight">整理完成</h2>
                <p className="text-sm text-muted-foreground">处理目录：{targetDisplayLabel}</p>
                <p className="text-sm text-muted-foreground">
                  成功：{successCount} 个文件 / 失败：{effectiveProgress.failures.length} 个文件
                </p>
              </div>
            </div>
          </div>
        )}

        {phase === "error" && (
          <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-5 shadow-sm">
            <div className="flex items-start gap-4">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
                <TriangleAlert className="h-5 w-5" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-xl font-semibold tracking-tight">处理失败</h2>
                <p className="text-sm text-muted-foreground">{error ?? "OCR 预处理执行失败。"}</p>
              </div>
            </div>
          </div>
        )}

        <div className="space-y-4 rounded-2xl border bg-card p-5 shadow-sm">
          <div className="space-y-2">
            <Label htmlFor="ocr-target-level-1">快捷目录</Label>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <Select
                value={selectedFirstLevelPath}
                onValueChange={(value) => {
                  if (value) {
                    setTargetDir(value)
                  }
                }}
              >
                <SelectTrigger
                  id="ocr-target-level-1"
                  className="w-full sm:max-w-sm"
                  disabled={directoryOptionsLoading}
                >
                  <SelectValue placeholder="请选择目录">
                    {shortcutDirectoryLabel}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={casePath}>案件根目录</SelectItem>
                  {directoryGroups.map((group) => (
                    <SelectItem key={group.value} value={group.value}>
                      {group.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="outline"
                size="default"
                className="w-full sm:w-auto"
                onClick={() => setDirectoryPickerOpen(true)}
              >
                更多目录…
              </Button>
            </div>
          </div>

          <div className="rounded-xl bg-muted/40 px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs text-muted-foreground">当前目标</div>
                <div className="mt-1 text-sm font-medium text-foreground">{targetDisplayLabel}</div>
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
            <div className="rounded-xl border bg-card p-3">
              <div className="text-xs text-muted-foreground">支持文件</div>
              <div className="mt-1 text-xl font-semibold text-foreground">{totalFiles}</div>
            </div>
            <div className="rounded-xl border bg-card p-3">
              <div className="text-xs text-muted-foreground">已缓存</div>
              <div className="mt-1 text-xl font-semibold text-foreground">{cachedCount}</div>
            </div>
            <div className="rounded-xl border bg-card p-3">
              <div className="text-xs text-muted-foreground">待整理</div>
              <div className="mt-1 text-xl font-semibold text-foreground">{incrementalFiles}</div>
            </div>
            <div className="rounded-xl border bg-card p-3">
              <div className="text-xs text-muted-foreground">无效缓存</div>
              <div className="mt-1 text-xl font-semibold text-foreground">{staleCacheFiles}</div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Button unstyled
              variant="ghost"
              type="button"
              onClick={() => void handleStartOcr("full")}
              disabled={!canStartFull}
              className="rounded-xl border bg-card p-4 text-left transition-colors hover:border-primary hover:bg-muted disabled:cursor-not-allowed disabled:border-border disabled:bg-muted/20 disabled:opacity-60"
            >
              <div className="font-medium text-foreground">全量整理</div>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                重新整理当前目录内全部支持文件，适合 OCR 配置变化或需要整体重跑时使用。
              </p>
              <div className="mt-3 text-xs text-muted-foreground">本次将整理 {totalFiles} 个文件</div>
            </Button>

            <Button unstyled
              variant="ghost"
              type="button"
              onClick={() => void handleStartOcr("incremental")}
              disabled={!canStartIncremental}
              className="rounded-xl border bg-card p-4 text-left transition-colors hover:border-primary hover:bg-muted disabled:cursor-not-allowed disabled:border-border disabled:bg-muted/20 disabled:opacity-60"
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
            </Button>
          </div>

          {phase === "error" && (
            <div className="flex justify-end">
              <Button type="button" variant="outline" onClick={handleRetry}>
                重试统计
              </Button>
            </div>
          )}

          {effectiveProgress.failures.length > 0 && (
            <div className="rounded-xl border border-destructive/20 bg-card p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-foreground">失败文件</div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    以下文件未完成 OCR，可检查源文件或调整 OCR 配置后重试。
                  </div>
                </div>
                <Badge variant="destructive">{effectiveProgress.failures.length}</Badge>
              </div>
              <ScrollArea className="mt-3 max-h-60">
                <div className="space-y-2 pr-3">
                  {effectiveProgress.failures.map((failure) => (
                    <div
                      key={`${failure.filePath}-${failure.message}`}
                      className="rounded-lg bg-muted/40 px-3 py-2"
                    >
                      <div className="break-all text-sm font-medium text-foreground">
                        {failure.filePath}
                      </div>
                      <div className="mt-1 text-xs leading-5 text-muted-foreground">
                        {failure.message}
                      </div>
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
