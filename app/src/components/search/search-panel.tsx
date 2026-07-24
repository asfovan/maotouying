import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  ChevronDown,
  ChevronRight,
  Clock3,
  Folder,
  Loader2,
  RefreshCw,
  Search,
  TriangleAlert,
  X,
} from "lucide-react"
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
import { Input } from "@/components/ui/input"
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  type ResizableLayout,
  type ResizablePanelRef,
} from "@/components/ui/resizable"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import { basename, joinPath, relativePath } from "@/lib/path-utils"
import { cn } from "@/lib/utils"
import { SearchFileDrawer } from "./search-file-drawer"
import { SearchResultItem } from "./search-result-item"
import {
  findSearchDirectoryAncestorKeys,
  formatSearchDirectoryLabel,
  type SearchDirectoryNode,
} from "./search-utils"
import { formatSearchIndexedAt, useSearchView } from "./search-view-context"

function SearchStatCard({
  label,
  value,
  loading,
  icon,
}: {
  label: string
  value: string
  loading: boolean
  icon?: React.ReactNode
}) {
  return (
    <div className="min-w-0 rounded-[16px] border border-[var(--skill-border)] bg-[#EEEEEA] px-3.5 py-2.5 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] dark:bg-[var(--skill-muted)]">
      <div className="flex items-center gap-1.5 text-[11px] text-[var(--skill-muted-foreground)]">
        {icon}
        {label}
      </div>
      {loading ? (
        <div className="mt-1.5 h-5 w-20 animate-pulse rounded-md bg-[var(--skill-muted)]" />
      ) : (
        <div className="mt-1 truncate text-sm font-normal tabular-nums text-[var(--skill-foreground)]">
          {value}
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
  node: SearchDirectoryNode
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
            aria-label={isExpanded ? `收起 ${node.name}` : `展开 ${node.name}`}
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

function SearchEmptyState({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-40 items-center justify-center rounded-[18px] border border-dashed border-[var(--skill-border-strong)] px-6 py-10 text-center text-sm text-[var(--skill-muted-foreground)]">
      {children}
    </div>
  )
}

export function SearchPanel() {
  const {
    currentCase,
    searchQuery,
    setSearchQuery,
    selectedDirectory,
    setSelectedDirectory,
    directoryTree,
    submittedSearch,
    conditionsChanged,
    indexStatus,
    results,
    searchError,
    searching,
    loadingStatus,
    isIndexing,
    setDrawerFilePath,
    handleSearch,
    handleRebuildIndex,
  } = useSearchView()
  const [directoryPickerOpen, setDirectoryPickerOpen] = useState(false)
  const [expandedDirectoryKeys, setExpandedDirectoryKeys] = useState<Set<string>>(new Set())
  const [controlsPanelWide, setControlsPanelWide] = useState(false)
  const controlsPanelRef = useRef<ResizablePanelRef | null>(null)

  const casePath = currentCase?.path ?? ""
  const selectedRelativePath = casePath ? relativePath(casePath, selectedDirectory) ?? "" : ""
  const selectedSegments = selectedRelativePath.split("/").filter(Boolean)
  const selectedFirstLevelPath = selectedSegments[0]
    ? joinPath(casePath, selectedSegments[0])
    : casePath
  const selectedDirectoryLabel = casePath
    ? formatSearchDirectoryLabel(casePath, selectedDirectory)
    : "全部"
  const submittedDirectoryLabel = submittedSearch && casePath
    ? formatSearchDirectoryLabel(casePath, submittedSearch.directory)
    : "全部"
  const resultCountLabel = results ? `${results.total} 条` : "等待搜索"

  const topLevelDirectories = useMemo(
    () => directoryTree.map((node) => ({ label: node.name, value: node.path })),
    [directoryTree],
  )

  useEffect(() => {
    if (!directoryPickerOpen) {
      return
    }

    const expanded = new Set(directoryTree.map((node) => node.key))
    for (const key of findSearchDirectoryAncestorKeys(directoryTree, selectedDirectory)) {
      expanded.add(key)
    }
    setExpandedDirectoryKeys(expanded)
  }, [directoryPickerOpen, directoryTree, selectedDirectory])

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

  function selectDirectory(path: string) {
    setSelectedDirectory(path)
    setDirectoryPickerOpen(false)
  }

  const handleSearchLayoutChanged = useCallback((
    _layout: ResizableLayout,
    meta: { isUserInteraction: boolean },
  ) => {
    if (!meta.isUserInteraction) {
      return
    }

    const width = controlsPanelRef.current?.getSize().inPixels ?? 0
    setControlsPanelWide(width >= 440)
  }, [])

  if (!currentCase) {
    return (
      <div className="skills-reference-surface flex h-full items-center justify-center bg-[var(--skill-canvas)] p-8">
        <div className="max-w-md space-y-2 text-center">
          <h2 className="text-lg font-semibold">未打开案件</h2>
          <p className="text-sm text-[var(--skill-muted-foreground)]">
            请先打开案件，再执行全文搜索。
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="skills-reference-surface h-full min-h-0 min-w-0 overflow-hidden bg-[var(--skill-canvas)] text-[var(--skill-foreground)] [@media(max-height:600px)]:overflow-y-auto">
      <Dialog open={directoryPickerOpen} onOpenChange={setDirectoryPickerOpen}>
        <DialogContent size="lg" className="skills-reference-surface gap-0 p-0">
          <DialogHeader className="px-5 pt-5">
            <DialogTitle>选择搜索目录</DialogTitle>
            <DialogDescription>仅显示当前案件内的相对目录，搜索不会读取案件外路径。</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-2 px-4 pb-4">
            <Button
              unstyled
              variant="ghost"
              type="button"
              onClick={() => selectDirectory(casePath)}
              className={cn(
                "flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left transition-colors hover:bg-[var(--skill-muted)]",
                selectedDirectory === casePath && "bg-[var(--skill-accent-soft)] text-[var(--skill-accent)]",
              )}
            >
              <Folder className="size-4 shrink-0 text-[var(--skill-muted-foreground)]" />
              <span className="font-medium">全部</span>
            </Button>
            <ScrollArea className="max-h-[min(24rem,55dvh)]">
              <div className="space-y-1 pr-2">
                {directoryTree.map((node) => (
                  <DirectoryPickerTreeItem
                    key={node.key}
                    node={node}
                    depth={0}
                    expandedKeys={expandedDirectoryKeys}
                    selectedPath={selectedDirectory}
                    onToggle={toggleDirectoryExpanded}
                    onSelect={selectDirectory}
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
            <Button type="button" variant="outline" onClick={() => setDirectoryPickerOpen(false)}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <SearchFileDrawer />

      <div className="h-full w-full [@media(max-height:600px)]:min-h-[640px]">
        <ResizablePanelGroup
          id="search-workspace-layout"
          orientation="horizontal"
          resizeTargetMinimumSize={{ fine: 6, coarse: 24 }}
          onLayoutChanged={handleSearchLayoutChanged}
          className="min-w-0 overflow-hidden"
        >
          <ResizablePanel
            id="search-controls"
            panelRef={controlsPanelRef}
            defaultSize={340}
            minSize={254}
            maxSize="48%"
            groupResizeBehavior="preserve-pixel-size"
            className="min-w-0 overflow-hidden"
          >
            <div className="flex h-full min-w-0 flex-col gap-4 overflow-y-auto px-[11px] pt-2.5 font-normal">
              <section className="min-w-0 shrink-0 space-y-2">
                <div className="flex items-center gap-2 px-1">
                  <span className="text-[10px] font-normal tracking-[0.16em] text-[var(--skill-accent)]">STEP 1</span>
                  <h2 className="text-sm font-normal">选择搜索目录</h2>
                </div>
                <div className="flex min-w-0 items-center gap-2">
                  <Select
                    value={selectedFirstLevelPath}
                    onValueChange={(value) => value && setSelectedDirectory(value)}
                  >
                    <SelectTrigger className="h-8 w-28 shrink-0 rounded-full border-[var(--skill-border)] bg-transparent text-[12px] font-normal shadow-none">
                      <SelectValue placeholder="快捷目录">
                        {selectedFirstLevelPath === casePath ? "全部" : `${basename(selectedFirstLevelPath)}/`}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={casePath} className="text-[12px] font-normal">全部</SelectItem>
                      {topLevelDirectories.map((directory) => (
                        <SelectItem
                          key={directory.value}
                          value={directory.value}
                          className="text-[12px] font-normal"
                        >
                          {directory.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-8 w-28 shrink-0 rounded-full border-[var(--skill-border)] bg-transparent px-3 text-[12px] font-normal shadow-none"
                    onClick={() => setDirectoryPickerOpen(true)}
                  >
                    选择更多目录
                  </Button>
                </div>
                <div className="flex min-w-0 items-center px-1 text-[11px] text-[var(--skill-muted-foreground)]">
                  <span className="shrink-0">已选择：</span>
                  <TruncatedTextTooltip
                    text={selectedDirectoryLabel}
                    className="min-w-0 flex-1 text-[var(--skill-foreground)]"
                    tooltipClassName="max-w-lg"
                    align="start"
                  />
                </div>
              </section>

              <section className="min-w-0 shrink-0 space-y-2">
                <div className="flex items-center gap-2 px-1">
                  <span className="text-[10px] font-normal tracking-[0.16em] text-[var(--skill-accent)]">STEP 2</span>
                  <h2 className="text-sm font-normal">输入搜索内容</h2>
                </div>
                <div className="relative min-w-0">
                  <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[var(--skill-placeholder)]" />
                  <Input
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault()
                        void handleSearch()
                      }
                    }}
                    placeholder="输入关键词，按 Enter 搜索"
                    className="h-9 rounded-xl border-[var(--skill-border)] bg-[var(--skill-card)] pr-9 pl-9 shadow-none placeholder:text-[13px]"
                  />
                  {searchQuery ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => setSearchQuery("")}
                      aria-label="清除搜索关键词"
                      tooltip="清除搜索关键词"
                      className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-full text-[var(--skill-muted-foreground)]"
                    >
                      <X className="size-3.5" />
                    </Button>
                  ) : null}
                </div>
                {conditionsChanged ? (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/25 dark:text-amber-100">
                    <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                    搜索条件已变化，当前仍显示上一次结果；按 Enter 后更新。
                  </div>
                ) : null}
              </section>

              <section className="min-w-0 shrink-0 space-y-2">
                <div className="flex min-w-0 items-center justify-between gap-2 px-1">
                  <h2 className="text-sm font-normal">案件索引</h2>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 shrink-0 rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] px-3 text-[12px] font-normal shadow-none"
                    onClick={() => void handleRebuildIndex()}
                    disabled={isIndexing || loadingStatus || searching}
                  >
                    <RefreshCw className={cn("size-3.5", (isIndexing || loadingStatus) && "animate-spin")} />
                    {isIndexing ? "索引中..." : "重建索引"}
                  </Button>
                </div>
                <div className={cn("grid gap-2", controlsPanelWide ? "grid-cols-2" : "grid-cols-1")}>
                  <SearchStatCard
                    label="整个案件 · 已索引 / 总文件"
                    value={`${indexStatus?.indexed_files ?? 0} / ${indexStatus?.total_files ?? 0}`}
                    loading={loadingStatus}
                  />
                  <SearchStatCard
                    label="整个案件 · 待 OCR"
                    value={`${indexStatus?.needs_ocr ?? 0} 个`}
                    loading={loadingStatus}
                  />
                  <div className={controlsPanelWide ? "col-span-2" : undefined}>
                    <SearchStatCard
                      label="整个案件 · 最近索引"
                      value={formatSearchIndexedAt(indexStatus?.last_indexed ?? null)}
                      loading={loadingStatus}
                      icon={<Clock3 className="size-3" />}
                    />
                  </div>
                </div>
              </section>
            </div>
          </ResizablePanel>

          <ResizableHandle
            aria-label="调整搜索条件栏宽度"
            className="w-px shrink-0 cursor-default bg-[#EEEEEA] after:w-1.5"
          />

          <ResizablePanel id="search-results" minSize={232} className="min-w-0 overflow-hidden">
            <section className="flex h-full min-h-0 flex-col overflow-hidden">
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--skill-border)] px-4 py-2.5">
                <div className="min-w-0">
                  <div className="text-sm font-semibold">搜索结果</div>
                  <div className="mt-0.5 truncate text-[11px] text-[var(--skill-muted-foreground)]">
                    {submittedSearch
                      ? `“${submittedSearch.query || "空关键词"}” · ${submittedDirectoryLabel}`
                      : "提交搜索后，命中片段会按相关度显示在这里。"}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-sm font-semibold tabular-nums">{resultCountLabel}</div>
                  {results?.truncated ? (
                    <div className="text-[10px] text-[var(--skill-muted-foreground)]">结果较多，已按上限截断</div>
                  ) : null}
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5 sm:px-3">
                {searching ? (
                  <div className="flex min-h-40 items-center justify-center text-sm text-[var(--skill-muted-foreground)]">
                    <Loader2 className="mr-2 size-4 animate-spin" />
                    正在搜索案件索引...
                  </div>
                ) : searchError ? (
                  <div className="m-2 flex gap-3 rounded-[16px] border border-destructive/30 bg-destructive/5 px-4 py-3">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
                    <div className="min-w-0">
                      <div className="text-sm font-medium">搜索失败</div>
                      <div className="mt-1 break-words text-xs text-[var(--skill-muted-foreground)]">{searchError}</div>
                    </div>
                  </div>
                ) : results?.matches.length ? (
                  <div>
                    {results.matches.map((match, index) => (
                      <SearchResultItem
                        key={`${match.file_path}-${match.chunk_index}-${index}`}
                        match={match}
                        onOpen={() => setDrawerFilePath(joinPath(casePath, match.file_path))}
                      />
                    ))}
                  </div>
                ) : results ? (
                  <SearchEmptyState>
                    {submittedSearch?.query ? "未找到相关内容" : "请输入关键词后重新搜索"}
                  </SearchEmptyState>
                ) : (
                  <SearchEmptyState>输入关键词并执行搜索，旧结果会一直保留到下一次提交。</SearchEmptyState>
                )}
              </div>
            </section>
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
    </div>
  )
}
