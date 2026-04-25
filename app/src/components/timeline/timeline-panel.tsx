import { useEffect, useMemo, useRef, useState } from "react"
import {
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Edit3,
  Loader2,
  RefreshCw,
  Save,
  Sparkles,
  X,
} from "lucide-react"
import ReactMarkdown from "react-markdown"
import { listDirectory } from "@/commands/fs"
import type { MilkdownEditorHandle } from "@/components/editor/milkdown-editor"
import { LazyMilkdownEditor } from "@/components/editor/lazy-milkdown-editor"
import { PlainTextEditor } from "@/components/editor/plain-text-editor"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { generateTimeline, type TimelineGenerationProgress } from "@/lib/timeline-generator"
import { relativePath } from "@/lib/path-utils"
import { parseTimelineMarkdown, type TimelineTreeNode } from "@/lib/timeline-parser"
import { normalizeTimelineMarkdown, readTimeline, writeTimeline } from "@/lib/timeline-store"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import { useTimelineGenerationStore } from "@/stores/timeline-generation-store"
import { showToast } from "@/stores/toast-store"
import type { FileNode } from "@/types/case"

type MarkdownEditMode = "rich" | "source"
type TimelineRowTone = "default" | "muted" | "warning"

interface TimelineEntryRow {
  key: string
  label: string
  events: string[]
  tone?: TimelineRowTone
}

interface TimelineMonthGroup {
  key: string
  label: string
  rows: TimelineEntryRow[]
  eventCount: number
}

interface TimelineDirectoryOption {
  label: string
  summaryLabel: string
  value: string
}

function buildNodeKey(parentKey: string, node: Pick<TimelineTreeNode, "level" | "label">): string {
  return `${parentKey}/${node.level}-${node.label}`
}

function collectAllExpandedKeys(nodes: TimelineTreeNode[]): string[] {
  return nodes.map((node) => buildNodeKey("root", node))
}

function collectInitialExpandedKeys(nodes: TimelineTreeNode[]): string[] {
  const latestYear = nodes.at(-1)
  return latestYear ? [buildNodeKey("root", latestYear)] : []
}

function countTimelineEvents(nodes: TimelineTreeNode[]): number {
  return nodes.reduce((sum, node) => sum + node.events.length + countTimelineEvents(node.children), 0)
}

function countNodesByLevel(nodes: TimelineTreeNode[], level: TimelineTreeNode["level"]): number {
  return nodes.reduce(
    (sum, node) => sum + (node.level === level ? 1 : 0) + countNodesByLevel(node.children, level),
    0,
  )
}

function findFirstEvent(nodes: TimelineTreeNode[]): string | null {
  for (const node of nodes) {
    if (node.events[0]) {
      return node.events[0]
    }

    const childEvent = findFirstEvent(node.children)
    if (childEvent) {
      return childEvent
    }
  }

  return null
}

function summarizeEventPreview(content: string | null, maxLength = 44): string {
  if (!content) {
    return ""
  }

  const normalized = content.replace(/\s+/g, " ").trim()
  if (normalized.length <= maxLength) {
    return normalized
  }

  return `${normalized.slice(0, maxLength)}…`
}

function buildMonthGroups(yearNode: TimelineTreeNode, yearKey: string): TimelineMonthGroup[] {
  const groups: TimelineMonthGroup[] = []

  if (yearNode.events.length > 0) {
    groups.push({
      key: `${yearKey}/floating-year-events`,
      label: "待补月份",
      eventCount: yearNode.events.length,
      rows: [
        {
          key: `${yearKey}/floating-year-events/summary`,
          label: "未归档",
          events: yearNode.events,
          tone: "muted",
        },
      ],
    })
  }

  for (const month of yearNode.children) {
    const monthKey = buildNodeKey(yearKey, month)
    const rows: TimelineEntryRow[] = []

    if (month.events.length > 0) {
      rows.push({
        key: `${monthKey}/floating-month-events`,
        label: "待补日期",
        events: month.events,
        tone: "muted",
      })
    }

    for (const day of month.children) {
      if (!day.events.length) {
        continue
      }

      rows.push({
        key: buildNodeKey(monthKey, day),
        label: day.label,
        events: day.events,
      })
    }

    if (!rows.length) {
      continue
    }

    groups.push({
      key: monthKey,
      label: month.label,
      rows,
      eventCount: rows.reduce((sum, row) => sum + row.events.length, 0),
    })
  }

  return groups
}

function TimelineEventMarkdown({ content }: { content: string }) {
  return (
    <div className="min-w-0 flex-1 text-[13px] leading-6 text-foreground sm:text-sm">
      <ReactMarkdown
        remarkPlugins={[]}
        components={{
          p: ({ children, ...props }) => (
            <p className="whitespace-pre-wrap break-words" {...props}>
              {children}
            </p>
          ),
          ul: ({ children, ...props }) => (
            <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground" {...props}>
              {children}
            </ul>
          ),
          li: ({ children, ...props }) => (
            <li className="pl-1" {...props}>
              {children}
            </li>
          ),
          a: ({ children, ...props }) => (
            <a className="text-primary underline underline-offset-4" {...props}>
              {children}
            </a>
          ),
          strong: ({ children, ...props }) => (
            <strong className="font-semibold" {...props}>
              {children}
            </strong>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}

function TimelineEventCluster({
  events,
  tone = "default",
}: {
  events: string[]
  tone?: TimelineRowTone
}) {
  return (
    <div
      className={cn(
        "rounded-xl border px-3 py-2.5",
        tone === "default" && "bg-background/90",
        tone === "muted" && "border-dashed bg-muted/25",
        tone === "warning" && "border-amber-500/25 bg-amber-500/6",
      )}
    >
      <div className="space-y-2">
        {events.map((event, index) => (
          <div key={index} className="flex items-start gap-2.5">
            <span
              className={cn(
                "mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary/75",
                tone === "muted" && "bg-muted-foreground/65",
                tone === "warning" && "bg-amber-600/85",
              )}
            />
            <TimelineEventMarkdown content={event} />
          </div>
        ))}
      </div>
    </div>
  )
}

function TimelineCompactStat({
  label,
  value,
}: {
  label: string
  value: string
}) {
  return (
    <span className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">
      {label} {value}
    </span>
  )
}

function buildTimelineTargetDirLabel(casePath: string, targetDir: string) {
  const pathLabel = relativePath(casePath, targetDir)
  if (!pathLabel) {
    return "根目录"
  }

  return `${pathLabel}/`
}

function collectTopLevelDirectoryOptions(casePath: string, nodes: FileNode[]): TimelineDirectoryOption[] {
  return nodes
    .filter((node) => node.is_dir && node.name !== ".zhenguo")
    .sort((left, right) => left.name.localeCompare(right.name, "zh-CN"))
    .map((directory) => {
      const nextRelativePath = relativePath(casePath, directory.path) ?? directory.name
      const normalizedLabel = nextRelativePath.replace(/\/+$/, "")

      return {
        label: normalizedLabel || directory.name,
        summaryLabel: normalizedLabel ? `${normalizedLabel}/` : `${directory.name}/`,
        value: directory.path,
      }
    })
}

function getGenerationStatusLabel(status: TimelineGenerationProgress["status"]) {
  switch (status) {
    case "scanning":
      return "正在扫描文件"
    case "extracting":
      return "正在提取事件"
    case "merging":
      return "正在合并已有时间线"
    case "writing":
      return "正在写入 timeline.md"
    case "done":
      return "已完成"
    case "error":
      return "生成失败"
    default:
      return "就绪"
  }
}

function getGenerationProgressValue(progress: TimelineGenerationProgress) {
  if (progress.status === "done") {
    return 100
  }

  if (progress.status === "writing") {
    return 98
  }

  if (progress.status === "merging") {
    return 92
  }

  if (progress.status === "scanning") {
    return 8
  }

  if (progress.totalFiles <= 0) {
    return 0
  }

  return (progress.processedFiles / progress.totalFiles) * 100
}

function TimelineMonthGroupSection({ group }: { group: TimelineMonthGroup }) {
  return (
    <section className="grid gap-2 md:grid-cols-[76px_1fr] md:gap-3">
      <div className="flex items-center gap-2 pt-1">
        <span className="inline-flex items-center rounded-full border border-border/70 bg-muted/35 px-2.5 py-1 text-xs font-medium text-foreground">
          {group.label}
        </span>
        <span className="text-xs text-muted-foreground">{group.eventCount} 条</span>
      </div>

      <div className="space-y-2.5">
        {group.rows.map((row) => (
          <div key={row.key} className="grid gap-2 md:grid-cols-[88px_1fr] md:items-start">
            <div
              className={cn(
                "pt-1.5 text-sm font-medium text-foreground",
                row.tone === "muted" && "text-muted-foreground",
              )}
            >
              {row.label}
            </div>
            <TimelineEventCluster events={row.events} tone={row.tone} />
          </div>
        ))}
      </div>
    </section>
  )
}

interface TimelineYearSectionProps {
  node: TimelineTreeNode
  nodeKey: string
  expandedKeys: Set<string>
  onToggle: (key: string) => void
  sectionRef?: (element: HTMLElement | null) => void
}

function TimelineYearSection({
  node,
  nodeKey,
  expandedKeys,
  onToggle,
  sectionRef,
}: TimelineYearSectionProps) {
  const isExpanded = expandedKeys.has(nodeKey)
  const eventCount = countTimelineEvents([node])
  const monthCount = node.children.length
  const dayCount = countNodesByLevel([node], 3)
  const preview = summarizeEventPreview(findFirstEvent([node]))
  const monthGroups = buildMonthGroups(node, nodeKey)

  return (
    <section ref={sectionRef} className="relative scroll-mt-28 pb-5 last:pb-0 sm:scroll-mt-32">
      <div className="absolute left-0 top-0 flex w-16 justify-center sm:w-20">
        <button
          type="button"
          onClick={() => onToggle(nodeKey)}
          className={cn(
            "inline-flex min-h-10 items-center justify-center rounded-full border px-3 py-2 text-xs font-semibold transition-colors sm:text-sm",
            isExpanded
              ? "border-primary/30 bg-primary/10 text-primary shadow-sm"
              : "border-border bg-background text-foreground hover:border-primary/20 hover:bg-muted/30",
          )}
        >
          {node.label}
        </button>
      </div>

      <div className="ml-20 rounded-2xl border bg-card sm:ml-24">
        <button
          type="button"
          onClick={() => onToggle(nodeKey)}
          className="flex w-full items-start justify-between gap-4 px-4 py-3 text-left transition-colors hover:bg-muted/20"
        >
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <TimelineCompactStat label="月份" value={String(monthCount)} />
              <TimelineCompactStat label="日期" value={String(dayCount)} />
              <TimelineCompactStat label="事实" value={String(eventCount)} />
            </div>
            {preview ? (
              <div className="truncate text-xs text-muted-foreground">首条事实：{preview}</div>
            ) : (
              <div className="text-xs text-muted-foreground">当前年份暂无可展示事实</div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2 pt-1 text-xs text-muted-foreground">
            <span>{isExpanded ? "收起" : "展开"}</span>
            {isExpanded ? (
              <ChevronDown className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
          </div>
        </button>

        {isExpanded ? (
          <div className="space-y-4 border-t px-4 py-4">
            {monthGroups.length > 0 ? (
              monthGroups.map((group) => <TimelineMonthGroupSection key={group.key} group={group} />)
            ) : (
              <div className="rounded-xl border border-dashed px-4 py-5 text-sm text-muted-foreground">
                当前年份暂无具体日期事实。
              </div>
            )}
          </div>
        ) : null}
      </div>
    </section>
  )
}

export function TimelinePanel() {
  const currentCase = useAppStore((state) => state.currentCase)
  const llmConfig = useAppStore((state) => state.llmConfig)
  const dataVersion = useAppStore((state) => state.dataVersion)
  const bumpDataVersion = useAppStore((state) => state.bumpDataVersion)
  const progress = useTimelineGenerationStore((state) => state.progress)
  const setProgress = useTimelineGenerationStore((state) => state.setProgress)
  const targetDirectory = useTimelineGenerationStore((state) => state.targetDirectory)
  const setTargetDirectory = useTimelineGenerationStore((state) => state.setTargetDirectory)
  const milkdownHandleRef = useRef<MilkdownEditorHandle | null>(null)
  const yearSectionRefs = useRef(new Map<string, HTMLElement>())
  const timelineAbortControllerRef = useRef<AbortController | null>(null)
  const [isEditing, setIsEditing] = useState(false)
  const [markdownEditMode, setMarkdownEditMode] = useState<MarkdownEditMode>("rich")
  const [savedMarkdown, setSavedMarkdown] = useState("")
  const [draftMarkdown, setDraftMarkdown] = useState("")
  const [editVersion, setEditVersion] = useState(0)
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [directoryOptions, setDirectoryOptions] = useState<TimelineDirectoryOption[]>([])
  const [directoryOptionsLoading, setDirectoryOptionsLoading] = useState(false)
  const [generatorExpanded, setGeneratorExpanded] = useState(true)

  useEffect(() => {
    if (!currentCase) {
      timelineAbortControllerRef.current?.abort()
      timelineAbortControllerRef.current = null
      setSavedMarkdown("")
      setDraftMarkdown("")
      setIsEditing(false)
      setLoading(false)
      setDirectoryOptions([])
      setDirectoryOptionsLoading(false)
      setGeneratorExpanded(true)
      setProgress(null)
      setTargetDirectory("")
      milkdownHandleRef.current = null
      yearSectionRefs.current.clear()
      return
    }

    let cancelled = false

    async function loadTimeline() {
      setLoading(true)

      try {
        const nextMarkdown = await readTimeline(currentCase.path)
        if (!cancelled) {
          setSavedMarkdown(nextMarkdown)
          setDraftMarkdown(nextMarkdown)
        }
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    void loadTimeline()

    return () => {
      cancelled = true
    }
  }, [currentCase, dataVersion])

  useEffect(() => {
    if (!currentCase) {
      return
    }

    let cancelled = false

    timelineAbortControllerRef.current?.abort()
    timelineAbortControllerRef.current = null
    setProgress(null)
    setTargetDirectory(currentCase.path)
    setDirectoryOptionsLoading(true)
    setGeneratorExpanded(true)

    listDirectory(currentCase.path)
      .then((entries) => {
        if (cancelled) {
          return
        }

        setDirectoryOptions([
          {
            label: "全部材料（根目录）",
            summaryLabel: "根目录",
            value: currentCase.path,
          },
          ...collectTopLevelDirectoryOptions(currentCase.path, entries),
        ])
      })
      .catch(() => {
        if (!cancelled) {
          setDirectoryOptions([
            {
              label: "全部材料（根目录）",
              summaryLabel: "根目录",
              value: currentCase.path,
            },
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
      timelineAbortControllerRef.current?.abort()
      timelineAbortControllerRef.current = null
    }
  }, [currentCase, setProgress, setTargetDirectory])

  const parsedTimeline = useMemo(() => parseTimelineMarkdown(draftMarkdown), [draftMarkdown])
  const yearCount = useMemo(() => parsedTimeline.roots.length, [parsedTimeline])
  const monthCount = useMemo(() => countNodesByLevel(parsedTimeline.roots, 2), [parsedTimeline])
  const knownEventCount = useMemo(() => countTimelineEvents(parsedTimeline.roots), [parsedTimeline])
  const unknownEventCount = parsedTimeline.unknown.length
  const totalEventCount = knownEventCount + unknownEventCount
  const dirty = draftMarkdown !== savedMarkdown
  const selectedTargetDirectory = currentCase ? targetDirectory || currentCase.path : ""
  const selectedDirectoryOption = directoryOptions.find((option) => option.value === selectedTargetDirectory)
  const generationRunning =
    progress !== null &&
    progress.status !== "done" &&
    progress.status !== "error"
  const generationStatusText = progress ? getGenerationStatusLabel(progress.status) : "待生成"
  const generationProgressValue = progress ? getGenerationProgressValue(progress) : 0
  const generationDirectorySummary =
    currentCase && selectedTargetDirectory
      ? buildTimelineTargetDirLabel(currentCase.path, selectedTargetDirectory)
      : ""

  useEffect(() => {
    const validKeys = new Set(collectAllExpandedKeys(parsedTimeline.roots))

    setExpandedKeys((current) => {
      const next = new Set([...current].filter((key) => validKeys.has(key)))

      if (next.size > 0) {
        return next
      }

      return new Set(collectInitialExpandedKeys(parsedTimeline.roots))
    })
  }, [parsedTimeline.roots])

  if (!currentCase) {
    return null
  }

  function getLatestRichMarkdown(): string {
    const nextMarkdown = milkdownHandleRef.current?.getMarkdown()
    const normalizedMarkdown =
      typeof nextMarkdown === "string" ? normalizeTimelineMarkdown(nextMarkdown) : draftMarkdown

    if (normalizedMarkdown !== draftMarkdown) {
      setDraftMarkdown(normalizedMarkdown)
      return normalizedMarkdown
    }

    return normalizedMarkdown
  }

  function handleEditingToggle() {
    if (isEditing && markdownEditMode === "rich") {
      getLatestRichMarkdown()
    }

    if (!isEditing) {
      setEditVersion((value) => value + 1)
    }

    setIsEditing((value) => !value)
  }

  function handleMarkdownModeChange(nextMode: MarkdownEditMode) {
    if (nextMode === markdownEditMode) {
      return
    }

    if (markdownEditMode === "rich") {
      getLatestRichMarkdown()
    }

    if (nextMode === "rich") {
      setEditVersion((value) => value + 1)
    }

    setMarkdownEditMode(nextMode)
  }

  async function handleSave() {
    if (loading) {
      return
    }

    setSaving(true)

    try {
      const nextMarkdown =
        isEditing && markdownEditMode === "rich" ? getLatestRichMarkdown() : draftMarkdown
      const normalizedMarkdown = normalizeTimelineMarkdown(nextMarkdown)

      await writeTimeline(currentCase.path, normalizedMarkdown)
      setSavedMarkdown(normalizedMarkdown)
      setDraftMarkdown(normalizedMarkdown)
      showToast("已保存", "success")
      bumpDataVersion()
    } catch (error) {
      showToast(`保存时间线失败：${error instanceof Error ? error.message : String(error)}`, "error")
    } finally {
      setSaving(false)
    }
  }

  async function handleGenerate() {
    if (!currentCase) {
      return
    }

    if (!selectedTargetDirectory) {
      showToast("请选择要扫描的目录。", "error")
      return
    }

    if (generationRunning) {
      return
    }

    timelineAbortControllerRef.current?.abort()
    const controller = new AbortController()
    timelineAbortControllerRef.current = controller
    setGeneratorExpanded(true)

    try {
      await generateTimeline({
        casePath: currentCase.path,
        targetDirectory: selectedTargetDirectory,
        config: llmConfig,
        signal: controller.signal,
        onProgress: setProgress,
      })

      if (controller.signal.aborted) {
        setProgress(null)
        showToast("已取消时间线生成。", "info")
        return
      }

      const finalProgress = useTimelineGenerationStore.getState().progress
      bumpDataVersion()
      showToast(
        `时间线已更新：从 ${finalProgress?.totalFiles ?? 0} 个文件提取 ${finalProgress?.extractedEvents ?? 0} 条事件。`,
        "success",
      )
    } catch (error) {
      if (controller.signal.aborted) {
        setProgress(null)
        showToast("已取消时间线生成。", "info")
        return
      }

      showToast(
        `生成时间线失败：${error instanceof Error ? error.message : String(error)}`,
        "error",
      )
    } finally {
      if (timelineAbortControllerRef.current === controller) {
        timelineAbortControllerRef.current = null
      }
    }
  }

  function handleCancelGeneration() {
    timelineAbortControllerRef.current?.abort()
  }

  function handleRetryGeneration() {
    void handleGenerate()
  }

  function toggleExpanded(key: string) {
    setExpandedKeys((current) => {
      const next = new Set(current)

      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }

      return next
    })
  }

  function handleExpandAll() {
    setExpandedKeys(new Set(collectAllExpandedKeys(parsedTimeline.roots)))
  }

  function handleCollapseAll() {
    setExpandedKeys(new Set())
  }

  function handleFocusYear(key: string) {
    setExpandedKeys(new Set([key]))

    window.requestAnimationFrame(() => {
      yearSectionRefs.current.get(key)?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      })
    })
  }

  const statusText = loading
    ? "加载中..."
    : saving
      ? "保存中..."
      : dirty
        ? "未保存"
        : totalEventCount > 0
          ? `已载入 ${totalEventCount} 条事件`
          : "就绪"

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between border-b px-4 py-2">
        <div className="min-w-0">
          <div className="text-sm font-medium">时间线</div>
          <div className="text-xs text-muted-foreground">{statusText} · timeline.md</div>
        </div>

        <div className="flex items-center gap-3">
          <TooltipProvider>
            {isEditing ? (
              <div className="flex items-center rounded-lg border bg-muted/40 p-0.5">
                <Button
                  type="button"
                  variant={markdownEditMode === "rich" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => handleMarkdownModeChange("rich")}
                >
                  富编辑
                </Button>
                <Button
                  type="button"
                  variant={markdownEditMode === "source" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => handleMarkdownModeChange("source")}
                >
                  Markdown 源码
                </Button>
              </div>
            ) : null}

            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isEditing}
                    onClick={handleEditingToggle}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                      isEditing ? "bg-primary" : "bg-muted"
                    }`}
                    aria-label="切换时间线编辑模式"
                  />
                }
              >
                <span
                  className={`inline-flex h-5 w-5 items-center justify-center rounded-full bg-background text-muted-foreground shadow-sm transition-transform ${
                    isEditing ? "translate-x-5" : "translate-x-0.5"
                  }`}
                >
                  <Edit3 className="h-3 w-3" />
                </span>
              </TooltipTrigger>
              <TooltipContent>{isEditing ? "关闭编辑" : "开启编辑"}</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    onClick={handleSave}
                    disabled={saving || loading || !dirty}
                  />
                }
              >
                <Save className="h-4 w-4" />
              </TooltipTrigger>
              <TooltipContent>保存</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col p-4">
        <div className="mb-4 rounded-2xl border bg-card shadow-sm">
          <button
            type="button"
            onClick={() => setGeneratorExpanded((value) => !value)}
            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/20"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <Sparkles className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-foreground">生成事实时间线</div>
                <div className="text-xs text-muted-foreground">
                  {progress
                    ? `${generationStatusText}${generationDirectorySummary ? ` · ${generationDirectorySummary}` : ""}`
                    : "从所选目录抽取事实事件并写入 timeline.md"}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
              {progress?.status === "done" ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-1 text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  已完成
                </span>
              ) : null}
              {generationRunning ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {generatorExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </div>
          </button>

          {generatorExpanded ? (
            <div className="space-y-4 border-t px-4 py-4">
              {progress === null ? (
                <>
                  <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
                    <div className="space-y-2">
                      <div className="text-xs text-muted-foreground">扫描目录</div>
                      <Select value={selectedTargetDirectory} onValueChange={setTargetDirectory}>
                        <SelectTrigger className="h-10 w-full" disabled={directoryOptionsLoading}>
                          <SelectValue placeholder="请选择目录">
                            {selectedDirectoryOption?.label ?? "全部材料（根目录）"}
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
                    </div>

                    <Button
                      type="button"
                      className="h-10 gap-2"
                      onClick={() => void handleGenerate()}
                      disabled={directoryOptionsLoading || !selectedTargetDirectory}
                    >
                      <Sparkles className="h-4 w-4" />
                      开始生成
                    </Button>
                  </div>

                  <div className="text-xs text-muted-foreground">
                    当前目标：{selectedDirectoryOption?.summaryLabel || generationDirectorySummary || "根目录"}
                  </div>
                </>
              ) : generationRunning ? (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="text-sm font-medium text-foreground">{generationStatusText}</div>
                      <div className="text-xs text-muted-foreground">
                        {progress.currentFile
                          ? `正在处理：${progress.currentFile}`
                          : generationDirectorySummary
                            ? `扫描范围：${generationDirectorySummary}`
                            : "正在准备任务"}
                      </div>
                    </div>

                    <Button type="button" variant="outline" size="sm" onClick={handleCancelGeneration}>
                      <X className="h-4 w-4" />
                      取消
                    </Button>
                  </div>

                  <Progress value={generationProgressValue} className="h-2" />

                  <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
                    <span>
                      {progress.totalFiles > 0
                        ? `${progress.processedFiles} / ${progress.totalFiles} 个文件`
                        : "正在统计文件"}
                    </span>
                    <span>已提取 {progress.extractedEvents} 条事件</span>
                  </div>
                </>
              ) : progress.status === "done" ? (
                <div className="space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600">
                      <CheckCircle2 className="h-5 w-5" />
                    </div>
                    <div className="space-y-1">
                      <div className="text-sm font-medium text-foreground">
                        已完成，从 {progress.totalFiles} 个文件提取 {progress.extractedEvents} 条事件
                      </div>
                      <div className="text-xs text-muted-foreground">
                        写入位置：timeline.md
                        {generationDirectorySummary ? ` · 扫描范围：${generationDirectorySummary}` : ""}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" onClick={() => void handleGenerate()} className="gap-2">
                      <RefreshCw className="h-4 w-4" />
                      重新生成
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
                      <CircleAlert className="h-5 w-5" />
                    </div>
                    <div className="space-y-1">
                      <div className="text-sm font-medium text-foreground">生成失败</div>
                      <div className="text-xs text-muted-foreground">
                        {progress.error ?? "时间线生成过程中出现异常。"}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" onClick={handleRetryGeneration} className="gap-2">
                      <RefreshCw className="h-4 w-4" />
                      重试
                    </Button>
                    <Button type="button" variant="outline" onClick={() => setProgress(null)}>
                      清除状态
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>

        {loading ? (
          <div className="flex min-h-0 flex-1 items-center justify-center rounded-xl border bg-background text-sm text-muted-foreground">
            <div className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>正在读取 `timeline.md`...</span>
            </div>
          </div>
        ) : isEditing ? (
          markdownEditMode === "rich" ? (
            <LazyMilkdownEditor
              editorKey={`timeline-${currentCase.path}-${editVersion}`}
              initialValue={draftMarkdown}
              disabled={saving}
              onChange={(next) => setDraftMarkdown(normalizeTimelineMarkdown(next))}
              onError={(message) => showToast(message, "error")}
              onReady={(handle) => {
                milkdownHandleRef.current = handle
              }}
            />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <PlainTextEditor
                value={draftMarkdown}
                disabled={saving}
                onChange={setDraftMarkdown}
                onSave={handleSave}
              />
            </div>
          )
        ) : totalEventCount === 0 ? (
          <div className="flex min-h-0 flex-1 items-center justify-center rounded-xl border border-dashed px-8 text-center text-sm text-muted-foreground">
            暂无时间线事件。开启编辑后可直接维护 `timeline.md`，或使用上方生成功能自动提取。
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            <div className="space-y-4">
              <div className="sticky top-0 z-30 rounded-2xl border bg-background px-4 py-3 shadow-sm backdrop-blur supports-[backdrop-filter]:bg-background/95">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                      <CalendarDays className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-base font-semibold text-foreground">事实时间线</div>
                      <div className="text-xs text-muted-foreground">
                        年份作为主轴节点，展开后按月份分块展示日期与事实。
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <TimelineCompactStat label="年份" value={String(yearCount)} />
                    <TimelineCompactStat label="月份" value={String(monthCount)} />
                    <TimelineCompactStat label="事实" value={String(totalEventCount)} />
                    {unknownEventCount > 0 ? (
                      <TimelineCompactStat label="待核实日期" value={String(unknownEventCount)} />
                    ) : null}
                    <Button type="button" variant="outline" size="sm" onClick={handleExpandAll}>
                      展开全部
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={handleCollapseAll}>
                      收起全部
                    </Button>
                  </div>
                </div>

                {parsedTimeline.roots.length > 1 ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3">
                    <span className="text-xs text-muted-foreground">快速定位</span>
                    {parsedTimeline.roots.map((root) => {
                      const rootKey = buildNodeKey("root", root)
                      const active = expandedKeys.has(rootKey)

                      return (
                        <button
                          key={rootKey}
                          type="button"
                          onClick={() => handleFocusYear(rootKey)}
                          className={cn(
                            "rounded-full border px-3 py-1 text-xs transition-colors",
                            active
                              ? "border-primary/30 bg-primary/10 text-primary"
                              : "bg-background text-muted-foreground hover:border-primary/20 hover:text-foreground",
                          )}
                        >
                          {root.label}
                        </button>
                      )
                    })}
                  </div>
                ) : null}
              </div>

              <div className="relative">
                <span className="absolute bottom-0 left-8 top-0 w-px bg-border sm:left-10" />

                <div className="space-y-0">
                  {parsedTimeline.roots.map((root) => {
                    const rootKey = buildNodeKey("root", root)

                    return (
                      <TimelineYearSection
                        key={rootKey}
                        node={root}
                        nodeKey={rootKey}
                        expandedKeys={expandedKeys}
                        onToggle={toggleExpanded}
                        sectionRef={(element) => {
                          if (element) {
                            yearSectionRefs.current.set(rootKey, element)
                            return
                          }

                          yearSectionRefs.current.delete(rootKey)
                        }}
                      />
                    )
                  })}
                </div>
              </div>

              {unknownEventCount > 0 ? (
                <section className="rounded-2xl border border-amber-500/20 bg-amber-500/8 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-amber-500/12 text-amber-700">
                        <CircleAlert className="h-4 w-4" />
                      </div>
                      <div className="space-y-1">
                        <div className="text-sm font-semibold text-foreground">日期不明</div>
                        <div className="text-xs text-muted-foreground">
                          以下事实尚未标记到具体日期，建议在编辑态补充到对应年月日节点。
                        </div>
                      </div>
                    </div>
                    <span className="rounded-full bg-background px-2.5 py-1 text-xs text-muted-foreground">
                      {unknownEventCount} 条
                    </span>
                  </div>

                  <div className="mt-3">
                    <TimelineEventCluster events={parsedTimeline.unknown} tone="warning" />
                  </div>
                </section>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
