import { useEffect, useMemo, useState, useSyncExternalStore } from "react"
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock3,
  Folder,
  Loader2,
  RefreshCw,
  ScanText,
  Settings2,
  Square,
  TriangleAlert,
} from "lucide-react"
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
import { Progress } from "@/components/ui/progress"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import { useOcrAvailability } from "@/hooks/use-llm-config-for-ocr"
import { isOcrPreprocessingCasePathAllowed } from "@/lib/case-folders"
import { basename, joinPath, relativePath } from "@/lib/path-utils"
import {
  getActiveSharedOcrBackgroundReads,
  getSharedOcrRuntimeVersion,
  subscribeSharedOcrRuntime,
} from "@/lib/ocr-cache"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import {
  getOcrStatsConfigSignature,
  useOcrCacheStore,
  type OcrCachePhase,
  type OcrStatsStatus,
} from "@/stores/ocr-cache-store"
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

function buildTargetLabel(casePath: string, target: { kind: "file" | "directory"; path: string }) {
  const pathLabel = relativePath(casePath, target.path)
  if (!pathLabel) return "案件根目录"
  return target.kind === "directory" ? `${pathLabel}/` : pathLabel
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
        .map((child) => ({ label: child.name, value: child.path })),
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

function collectFileValues(nodes: FileNode[]): string[] {
  return nodes.flatMap((node) => (
    node.is_dir
      ? collectFileValues(node.children ?? [])
      : [node.path]
  ))
}

function filterOcrPreprocessingNodes(casePath: string, nodes: FileNode[]): FileNode[] {
  return nodes.flatMap((node) => {
    if (!isOcrPreprocessingCasePathAllowed(relativePath(casePath, node.path))) {
      return []
    }
    if (!node.children?.length) {
      return [node]
    }
    return [{
      ...node,
      children: filterOcrPreprocessingNodes(casePath, node.children),
    }]
  })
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

function formatElapsed(ms: number) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return minutes > 0 ? `${minutes} 分 ${seconds} 秒` : `${seconds} 秒`
}

function getStatusMeta(phase: OcrCachePhase, statsStatus: OcrStatsStatus) {
  if (phase === "processing") return { label: "整理中", variant: "pending" as const }
  if (phase === "cancelling") return { label: "正在停止", variant: "warning" as const }
  if (phase === "done") return { label: "已完成", variant: "success" as const }
  if (phase === "cancelled") return { label: "已取消", variant: "muted" as const }
  if (phase === "error") return { label: "处理异常", variant: "destructive" as const }
  if (statsStatus === "loading" || statsStatus === "refreshing") {
    return { label: statsStatus === "loading" ? "统计中" : "更新中", variant: "warning" as const }
  }
  if (statsStatus === "error") return { label: "统计异常", variant: "destructive" as const }
  return { label: "待整理", variant: "muted" as const }
}

function EmptyCaseState() {
  return (
    <div className="skills-reference-surface flex h-full items-center justify-center bg-[var(--skill-canvas)] p-8">
      <div className="max-w-md space-y-2 text-center">
        <h2 className="text-lg font-semibold">未打开案件</h2>
        <p className="text-sm text-[var(--skill-muted-foreground)]">请先打开案件，再执行 OCR 文档预处理。</p>
      </div>
    </div>
  )
}

function StatCard({ label, value, loading, suffix }: {
  label: string
  value: number
  loading: boolean
  suffix?: string
}) {
  return (
    <div className="min-w-0 rounded-[18px] border border-[var(--skill-border)] bg-[#EEEEEA] px-4 py-3 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] dark:bg-[var(--skill-muted)]">
      <div className="text-[11px] text-[var(--skill-muted-foreground)]">{label}</div>
      {loading ? (
        <div className="mt-2 h-6 w-14 animate-pulse rounded-md bg-[var(--skill-muted)]" />
      ) : (
        <div className="mt-1 flex items-baseline gap-1">
          <span className="text-xl font-semibold tabular-nums text-[var(--skill-foreground)]">{value}</span>
          {suffix ? <span className="text-[11px] text-[var(--skill-muted-foreground)]">{suffix}</span> : null}
        </div>
      )}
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

  return (
    <div>
      <div className="flex items-center gap-1" style={{ paddingLeft: 4 + depth * 16 }}>
        {hasChildren ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => onToggle(node.key)}
            tooltip={isExpanded ? `收起 ${node.name}` : `展开 ${node.name}`}
            tooltipSide="right"
          >
            {isExpanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </Button>
        ) : (
          <span className="block size-7 shrink-0" aria-hidden="true" />
        )}
        <Button
          unstyled
          variant="ghost"
          type="button"
          onClick={() => onSelect(node.path)}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-[var(--skill-muted)]",
            isSelected && "bg-[var(--skill-accent-soft)] text-[var(--skill-accent)]",
          )}
        >
          <Folder className="size-4 shrink-0 text-[var(--skill-muted-foreground)]" />
          <TruncatedTextTooltip
            text={node.name}
            tooltipText={`${node.relativePath.split("/").filter(Boolean).join(" / ")}/`}
            className="min-w-0 flex-1 text-sm font-medium"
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
  const fileTree = useAppStore((state) => state.fileTree)
  const dataVersion = useAppStore((state) => state.dataVersion)
  const setSettingsDialogOpen = useAppStore((state) => state.setSettingsDialogOpen)
  const setSettingsSection = useAppStore((state) => state.setSettingsSection)
  const setLlmSettingsSection = useAppStore((state) => state.setLlmSettingsSection)
  const ocrAvailability = useOcrAvailability()
  const ocrConfigSignature = getOcrStatsConfigSignature(ocrAvailability.config)

  const phase = useOcrCacheStore((state) => state.phase)
  const target = useOcrCacheStore((state) => state.target)
  const progress = useOcrCacheStore((state) => state.progress)
  const executionError = useOcrCacheStore((state) => state.executionError)
  const cacheEntryCount = useOcrCacheStore((state) => state.cacheEntryCount)
  const checkpointEntryCount = useOcrCacheStore((state) => state.checkpointEntryCount)
  const statsStatus = useOcrCacheStore((state) => state.statsStatus)
  const statsSnapshot = useOcrCacheStore((state) => state.statsSnapshot)
  const scanError = useOcrCacheStore((state) => state.scanError)
  const startedAt = useOcrCacheStore((state) => state.startedAt)
  const initializeForCase = useOcrCacheStore((state) => state.initializeForCase)
  const setTarget = useOcrCacheStore((state) => state.setTarget)
  const scanTarget = useOcrCacheStore((state) => state.scanTarget)
  const clearCacheForTarget = useOcrCacheStore((state) => state.clearCacheForTarget)
  const clearInvalidCacheForTarget = useOcrCacheStore((state) => state.clearInvalidCacheForTarget)
  const startOcr = useOcrCacheStore((state) => state.startOcr)
  const cancelOcr = useOcrCacheStore((state) => state.cancelOcr)
  const reset = useOcrCacheStore((state) => state.reset)

  const [directoryPickerOpen, setDirectoryPickerOpen] = useState(false)
  const [expandedDirectoryKeys, setExpandedDirectoryKeys] = useState<Set<string>>(new Set())
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false)
  const [clearInvalidConfirmOpen, setClearInvalidConfirmOpen] = useState(false)
  const [clearing, setClearing] = useState<"all" | "invalid" | null>(null)
  const [now, setNow] = useState(Date.now())

  const casePath = currentCase?.path ?? ""
  useSyncExternalStore(
    subscribeSharedOcrRuntime,
    getSharedOcrRuntimeVersion,
    getSharedOcrRuntimeVersion,
  )
  const activeBackgroundReads = casePath
    ? getActiveSharedOcrBackgroundReads(casePath)
    : []
  const selectedTargetKind = target?.kind ?? "directory"
  const selectedTargetPath = casePath ? target?.path || casePath : ""
  const eligibleFileTree = useMemo(
    () => casePath ? filterOcrPreprocessingNodes(casePath, fileTree) : [],
    [casePath, fileTree],
  )
  const directoryGroups = useMemo(() => collectDirectoryGroups(eligibleFileTree), [eligibleFileTree])
  const directoryTree = useMemo(
    () => buildDirectoryTree(casePath, eligibleFileTree),
    [casePath, eligibleFileTree],
  )
  const allDirectoryValues = useMemo(
    () => new Set(casePath ? [casePath, ...collectDirectoryValues(directoryTree)] : []),
    [casePath, directoryTree],
  )
  const allFileValues = useMemo(() => new Set(collectFileValues(eligibleFileTree)), [eligibleFileTree])
  const selectedRelativePath = casePath ? relativePath(casePath, selectedTargetPath) ?? "" : ""
  const selectedTargetAllowed = casePath
    ? isOcrPreprocessingCasePathAllowed(relativePath(casePath, selectedTargetPath))
    : false
  const selectedSegments = selectedRelativePath.split("/").filter(Boolean)
  const selectedFirstLevelPath = selectedSegments[0] ? joinPath(casePath, selectedSegments[0]) : casePath
  const shortcutDirectoryLabel = selectedFirstLevelPath === casePath
    ? "全部"
    : `${basename(selectedFirstLevelPath)}/`
  const targetDisplayLabel = casePath
    ? buildTargetLabel(casePath, { kind: selectedTargetKind, path: selectedTargetPath })
    : ""
  const effectiveProgress = progress ?? { done: 0, total: 0, currentFile: "", failures: [] }
  const totalFiles = statsSnapshot?.totalFiles ?? 0
  const cachedFiles = statsSnapshot?.cachedFiles ?? 0
  const incrementalFiles = statsSnapshot?.incrementalFiles ?? 0
  const staleCacheFiles = statsSnapshot?.staleCacheFiles ?? 0
  const coverage = totalFiles > 0 ? Math.round((cachedFiles / totalFiles) * 100) : 0
  const isProcessing = phase === "processing" || phase === "cancelling"
  const isCancelling = phase === "cancelling"
  const isStatsBusy = statsStatus === "loading" || statsStatus === "refreshing"
  const isInitialStatsLoading = !statsSnapshot && (statsStatus === "idle" || statsStatus === "loading")
  const canStartFull = Boolean(ocrAvailability.config)
    && Boolean(statsSnapshot)
    && !isStatsBusy
    && !isProcessing
    && totalFiles > 0
  const canStartIncremental = canStartFull && incrementalFiles > 0
  const progressPercent = effectiveProgress.total > 0
    ? Math.round((effectiveProgress.done / effectiveProgress.total) * 100)
    : 0
  const successCount = Math.max(0, effectiveProgress.done - effectiveProgress.failures.length)
  const statusMeta = getStatusMeta(phase, statsStatus)
  const elapsed = startedAt ? formatElapsed(now - startedAt) : "0 秒"
  const clearableEntryCount = cacheEntryCount + checkpointEntryCount

  useEffect(() => {
    if (!casePath) {
      reset()
      return
    }
    initializeForCase(casePath)
  }, [casePath, initializeForCase, reset])

  useEffect(() => {
    if (
      !casePath
      || !selectedTargetPath
      || !selectedTargetAllowed
      || isProcessing
      || (
        fileTree.length > 0
        && (selectedTargetKind === "directory"
          ? !allDirectoryValues.has(selectedTargetPath)
          : !allFileValues.has(selectedTargetPath))
      )
    ) {
      return
    }
    void scanTarget(casePath, { kind: selectedTargetKind, path: selectedTargetPath })
  }, [
    allDirectoryValues,
    allFileValues,
    casePath,
    dataVersion,
    fileTree.length,
    isProcessing,
    ocrConfigSignature,
    scanTarget,
    selectedTargetKind,
    selectedTargetPath,
    selectedTargetAllowed,
  ])

  useEffect(() => {
    if (
      casePath
      && !isProcessing
      && selectedTargetPath
      && (
        !selectedTargetAllowed
        || (
          fileTree.length > 0
          && (selectedTargetKind === "directory"
            ? !allDirectoryValues.has(selectedTargetPath)
            : !allFileValues.has(selectedTargetPath))
        )
      )
    ) {
      setTarget({ kind: "directory", path: casePath })
    }
  }, [
    allDirectoryValues,
    allFileValues,
    casePath,
    fileTree.length,
    isProcessing,
    selectedTargetKind,
    selectedTargetPath,
    selectedTargetAllowed,
    setTarget,
  ])

  useEffect(() => {
    if (!directoryPickerOpen) return
    const expanded = new Set(directoryTree.map((node) => node.key))
    for (const key of findAncestorKeys(directoryTree, selectedTargetPath)) expanded.add(key)
    setExpandedDirectoryKeys(expanded)
  }, [directoryPickerOpen, directoryTree, selectedTargetPath])

  useEffect(() => {
    if (!isProcessing || !startedAt) return
    setNow(Date.now())
    const interval = globalThis.setInterval(() => setNow(Date.now()), 1_000)
    return () => globalThis.clearInterval(interval)
  }, [isProcessing, startedAt])

  if (!currentCase) return <EmptyCaseState />

  function openOcrSettings() {
    setSettingsSection("llm")
    setLlmSettingsSection("ocr")
    setSettingsDialogOpen(true)
  }

  async function handleStartOcr(mode: OcrProcessingMode) {
    if (!ocrAvailability.config) {
      openOcrSettings()
      return
    }
    if (isStatsBusy || !statsSnapshot) {
      showToast("范围统计尚未完成，请稍候。", "info")
      return
    }
    if (totalFiles === 0) {
      showToast("所选范围中没有可处理的 PDF、DOCX、JPG、JPEG 或 PNG 文件。", "error")
      return
    }
    if (mode === "incremental" && incrementalFiles === 0) {
      showToast("当前没有待整理文件，如需重跑请选择全量整理。", "info")
      return
    }
    try {
      await startOcr(casePath, mode)
    } catch (error) {
      showErrorToast(error)
    }
  }

  async function handleClearCache() {
    setClearing("all")
    try {
      const result = await clearCacheForTarget(casePath)
      setClearConfirmOpen(false)
      showToast(
        `已清除正文缓存 ${result.textCacheDeletedCount} 项、OCR 断点 ${result.checkpointDeletedCount} 项（共 ${result.deletedCount} 项）。`,
        "success",
      )
    } catch (error) {
      showErrorToast(error)
    } finally {
      setClearing(null)
    }
  }

  async function handleClearInvalidCache() {
    setClearing("invalid")
    try {
      const result = await clearInvalidCacheForTarget(casePath)
      setClearInvalidConfirmOpen(false)
      showToast(`已清除 ${result.deletedCount} 个无效 OCR 缓存文件。`, "success")
    } catch (error) {
      showErrorToast(error)
    } finally {
      setClearing(null)
    }
  }

  function toggleDirectoryExpanded(key: string) {
    setExpandedDirectoryKeys((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function handleSelectDirectory(path: string) {
    if (setTarget({ kind: "directory", path })) {
      setDirectoryPickerOpen(false)
    }
  }

  return (
    <ScrollArea
      fadeEdges
      className="skills-reference-surface h-full min-h-0 min-w-0 bg-[var(--skill-canvas)] text-[var(--skill-foreground)] [--scroll-fade-color:var(--skill-canvas)]"
    >
      <AlertDialog open={clearConfirmOpen} onOpenChange={setClearConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>清除 OCR 缓存</AlertDialogTitle>
            <AlertDialogDescription>
              将清除「{targetDisplayLabel}」范围内的正文缓存 {cacheEntryCount} 项、OCR 断点 {checkpointEntryCount} 项（共 {clearableEntryCount} 项）。整理稿不会被删除。清除 OCR 断点后，再次提取扫描 PDF 会重新调用 OCR 服务，并可能产生实际费用。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={clearing !== null}>取消</AlertDialogCancel>
            <AlertDialogAction disabled={clearing !== null} onClick={() => void handleClearCache()}>
              {clearing === "all" ? <Loader2 className="animate-spin" /> : null}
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
              即将清除「{targetDisplayLabel}」范围内 {staleCacheFiles} 个无效缓存文件。这些缓存对应的源文件已经不存在。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={clearing !== null}>取消</AlertDialogCancel>
            <AlertDialogAction disabled={clearing !== null} onClick={() => void handleClearInvalidCache()}>
              {clearing === "invalid" ? <Loader2 className="animate-spin" /> : null}
              确认清除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={directoryPickerOpen} onOpenChange={setDirectoryPickerOpen}>
        <DialogContent size="lg" className="skills-reference-surface gap-0 p-0">
          <DialogHeader className="px-5 pt-5">
            <DialogTitle>选择处理目录</DialogTitle>
            <DialogDescription>仅显示当前案件内的相对目录。</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-2 px-4 pb-4">
            <Button
              unstyled
              variant="ghost"
              type="button"
              onClick={() => handleSelectDirectory(casePath)}
              className={cn(
                "flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left transition-colors hover:bg-[var(--skill-muted)]",
                selectedTargetKind === "directory"
                  && selectedTargetPath === casePath
                  && "bg-[var(--skill-accent-soft)] text-[var(--skill-accent)]",
              )}
            >
              <Folder className="size-4 shrink-0 text-[var(--skill-muted-foreground)]" />
              <span className="font-medium">案件根目录</span>
            </Button>
            <ScrollArea className="max-h-[min(24rem,55dvh)]">
              <div className="space-y-1 pr-2">
                {directoryTree.map((node) => (
                  <DirectoryPickerTreeItem
                    key={node.key}
                    node={node}
                    depth={0}
                    expandedKeys={expandedDirectoryKeys}
                    selectedPath={selectedTargetKind === "directory" ? selectedTargetPath : ""}
                    onToggle={toggleDirectoryExpanded}
                    onSelect={handleSelectDirectory}
                  />
                ))}
                {directoryTree.length === 0 ? (
                  <div className="px-3 py-8 text-center text-sm text-[var(--skill-muted-foreground)]">
                    案件目录正在加载，或当前没有子目录。
                  </div>
                ) : null}
              </div>
            </ScrollArea>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDirectoryPickerOpen(false)}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-4 px-4 py-4 sm:px-6 lg:px-8">
        <header className="flex min-w-0 flex-col gap-3 border-b border-[var(--skill-border)] pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--skill-icon-surface)] text-[var(--skill-icon)]">
              <ScanText className="size-5" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-semibold tracking-tight">OCR 文档预处理</h1>
              <p className="mt-0.5 text-xs text-[var(--skill-muted-foreground)]">
                预先整理 PDF、DOCX、JPG、JPEG、PNG，供检索和 AI 办案复用。
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] shadow-none"
              onClick={() => void scanTarget(
                casePath,
                { kind: selectedTargetKind, path: selectedTargetPath },
                { force: true },
              )}
              disabled={isProcessing || isStatsBusy}
            >
              <RefreshCw className={cn("size-3.5", isStatsBusy && "animate-spin")} />
              刷新统计
            </Button>
          </div>
        </header>

        <section className="min-w-0 space-y-2">
          <div className="flex items-center gap-2 px-1">
            <span className="text-[10px] font-semibold tracking-[0.16em] text-[var(--skill-accent)]">STEP 1</span>
            <h2 className="text-sm font-semibold">选择需要处理的范围</h2>
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
              <Select
                value={selectedFirstLevelPath}
                onValueChange={(value) => value && setTarget({ kind: "directory", path: value })}
                disabled={isProcessing}
              >
                <SelectTrigger className="h-8 w-28 rounded-full border-[var(--skill-border)] bg-transparent text-[12px] font-normal shadow-none">
                  <SelectValue placeholder="快捷目录">{shortcutDirectoryLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={casePath} className="text-[12px] font-normal">全部</SelectItem>
                  {directoryGroups.map((group) => (
                    <SelectItem key={group.value} value={group.value} className="text-[12px] font-normal">
                      {group.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="outline"
                className="h-8 w-28 rounded-full border-[var(--skill-border)] bg-transparent px-3 text-[12px] font-normal shadow-none"
                onClick={() => setDirectoryPickerOpen(true)}
                disabled={isProcessing}
              >
                选择更多目录
              </Button>
            </div>
            <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-2 px-1 py-1">
              <span className="text-xs font-normal leading-5 text-[var(--skill-muted-foreground)]">已选择：</span>
              <span className="min-w-0 break-all text-xs font-normal leading-5 text-[var(--skill-foreground)]">
                {targetDisplayLabel}
              </span>
            </div>
          </div>
        </section>

        <section className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          <StatCard label="支持文件" value={totalFiles} loading={isInitialStatsLoading} suffix="个" />
          <StatCard label="已缓存" value={cachedFiles} loading={isInitialStatsLoading} suffix="个" />
          <StatCard label="待整理" value={incrementalFiles} loading={isInitialStatsLoading} suffix="个" />
          <StatCard label="无效缓存" value={staleCacheFiles} loading={isInitialStatsLoading} suffix="个" />
          <StatCard label="缓存覆盖率" value={coverage} loading={isInitialStatsLoading} suffix="%" />
        </section>

        {statsStatus === "refreshing" ? (
          <div className="flex items-center gap-2 px-1 text-xs text-[var(--skill-muted-foreground)]">
            <Loader2 className="size-3.5 animate-spin" />
            正在后台更新统计，当前数字暂时保留。
          </div>
        ) : null}

        {!ocrAvailability.config ? (
          <section className="flex flex-col gap-3 rounded-[18px] border border-amber-200 bg-amber-50 px-4 py-3 text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/25 dark:text-amber-100 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 gap-3">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-medium">尚未配置文档 OCR</p>
                <p className="mt-0.5 text-xs opacity-80">{ocrAvailability.message ?? "请先完成 OCR 配置。"}</p>
              </div>
            </div>
            <Button type="button" variant="outline" size="sm" className="shrink-0 bg-white/70 dark:bg-transparent" onClick={openOcrSettings}>
              <Settings2 className="size-3.5" />
              打开文档 OCR 设置
            </Button>
          </section>
        ) : null}

        {ocrAvailability.config && ocrAvailability.message ? (
          <p className="px-1 text-xs text-[var(--skill-muted-foreground)]">
            {ocrAvailability.message}
          </p>
        ) : null}

        {scanError ? (
          <section className="flex flex-col gap-3 rounded-[18px] border border-destructive/30 bg-destructive/5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 gap-3">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
              <div className="min-w-0">
                <p className="text-sm font-medium">范围统计失败</p>
                <p className="mt-0.5 break-words text-xs text-[var(--skill-muted-foreground)]">{scanError}</p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void scanTarget(
                casePath,
                { kind: selectedTargetKind, path: selectedTargetPath },
                { force: true },
              )}
            >
              重试统计
            </Button>
          </section>
        ) : null}

        <section className="min-w-0 space-y-2">
          <div className="flex items-center gap-2 px-1">
            <span className="text-[10px] font-semibold tracking-[0.16em] text-[var(--skill-accent)]">STEP 2</span>
            <h2 className="text-sm font-semibold">开始预处理</h2>
          </div>

          {isProcessing ? (
            <div className="rounded-[22px] border border-[var(--skill-border)] bg-transparent p-4 sm:p-5">
              <div className="flex min-w-0 items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold">
                    {isCancelling
                      ? "正在停止 OCR 任务"
                      : effectiveProgress.detail || "正在整理当前范围"}
                  </h2>
                  <TruncatedTextTooltip
                    text={effectiveProgress.currentFile || "正在准备文件列表…"}
                    className="mt-1 block min-w-0 text-xs text-[var(--skill-muted-foreground)]"
                    tooltipClassName="max-w-lg"
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  onClick={cancelOcr}
                  disabled={isCancelling}
                >
                  {isCancelling ? <Loader2 className="size-3 animate-spin" /> : <Square className="size-3 fill-current" />}
                  {isCancelling ? "正在停止" : "取消"}
                </Button>
              </div>
              <Progress value={progressPercent} className="mt-4 h-2" />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--skill-muted-foreground)]">
                <span>已处理 {effectiveProgress.done}/{effectiveProgress.total}，成功 {successCount}，失败 {effectiveProgress.failures.length}</span>
                <span className="flex items-center gap-1"><Clock3 className="size-3.5" />已耗时 {elapsed}</span>
              </div>
            </div>
          ) : (
            <div className="rounded-[22px] border border-[var(--skill-border)] bg-transparent p-4 sm:p-5">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold">选择整理方式</h3>
                  <p className="mt-1 text-xs leading-5 text-[var(--skill-muted-foreground)]">
                    全量会重跑全部支持文件；增量只处理新增、变更或缓存不兼容的文件。
                  </p>
                </div>
                <div className="grid shrink-0 grid-cols-1 gap-2 sm:grid-cols-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="h-auto min-h-11 justify-between gap-4 rounded-xl px-4 py-2 text-left"
                    onClick={() => void handleStartOcr("full")}
                    disabled={!canStartFull}
                  >
                    <span>
                      <span className="block text-sm font-medium">全量整理</span>
                      <span className="block text-[10px] font-normal text-muted-foreground">{totalFiles} 个文件</span>
                    </span>
                    <ScanText className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-auto min-h-11 justify-between gap-4 rounded-xl px-4 py-2 text-left"
                    onClick={() => void handleStartOcr("incremental")}
                    disabled={!canStartIncremental}
                  >
                    <span>
                      <span className="block text-sm font-medium">增量整理</span>
                      <span className="block text-[10px] font-normal text-muted-foreground">{incrementalFiles} 个待整理</span>
                    </span>
                    <RefreshCw className="size-4" />
                  </Button>
                </div>
              </div>
            </div>
          )}
        </section>

        {phase === "done" ? (
          <section className="flex items-start gap-3 rounded-[18px] border border-dashed border-[var(--skill-border)] bg-transparent px-4 py-3">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div>
              <p className="text-sm font-medium">整理完成</p>
              <p className="mt-0.5 text-xs text-[var(--skill-muted-foreground)]">成功 {successCount} 个，失败 {effectiveProgress.failures.length} 个。</p>
            </div>
          </section>
        ) : null}

        {phase === "cancelled" ? (
          <section className="rounded-[18px] border border-[var(--skill-border)] bg-[var(--skill-muted)] px-4 py-3 text-sm">
            OCR 任务已取消，已完成的缓存会保留。
          </section>
        ) : null}

        {executionError ? (
          <section className="flex items-start gap-3 rounded-[18px] border border-destructive/30 bg-destructive/5 px-4 py-3">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
            <div className="min-w-0">
              <p className="text-sm font-medium">OCR 处理失败</p>
              <p className="mt-0.5 break-words text-xs text-[var(--skill-muted-foreground)]">{executionError}</p>
            </div>
          </section>
        ) : null}

        {effectiveProgress.failures.length > 0 ? (
          <section className="rounded-[22px] border border-dashed border-[var(--skill-border)] bg-transparent p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold">失败文件</h2>
                <p className="mt-0.5 text-xs text-[var(--skill-muted-foreground)]">已完成的文件不会回滚，可处理问题后再次增量整理。</p>
              </div>
              <Badge variant="destructive">{effectiveProgress.failures.length}</Badge>
            </div>
            <ScrollArea className="mt-3" viewportClassName="max-h-64">
              <div className="divide-y divide-dashed divide-[var(--skill-border)] pr-3">
                {effectiveProgress.failures.map((failure) => (
                  <div key={`${failure.filePath}-${failure.message}`} className="py-2 first:pt-0 last:pb-0">
                    <div className="break-all text-xs font-medium">{failure.filePath}</div>
                    <div className="mt-1 break-words text-[11px] leading-5 text-[var(--skill-muted-foreground)]">{failure.message}</div>
                  </div>
                ))}
              </div>
            </ScrollArea>
          </section>
        ) : null}

        <footer className="flex flex-wrap items-center justify-between gap-2 px-1 pb-2 text-[11px] text-[var(--skill-muted-foreground)]">
          <span>
            {activeBackgroundReads.length > 0
              ? `AI 正在读取 ${activeBackgroundReads.map((read) => read.scopeLabel).join("、")}；该读取与面板任务共享上游额度，但不会互相阻塞。`
              : "统计只读取文件元数据；实际使用缓存时仍会校验完整 SHA-256。正文缓存与逐页 OCR 断点可在此清除；drafts/整理稿属于用户产出物，不在清理范围内。"}
          </span>
          <div className="flex items-center gap-2">
            {clearableEntryCount > 0 && !isProcessing ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => setClearConfirmOpen(true)}>清除缓存</Button>
            ) : null}
            {staleCacheFiles > 0 && !isProcessing ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => setClearInvalidConfirmOpen(true)}>清除无效缓存</Button>
            ) : null}
          </div>
        </footer>
      </div>
    </ScrollArea>
  )
}
