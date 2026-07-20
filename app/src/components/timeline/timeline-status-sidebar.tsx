import { Button } from "@/components/ui/button"
import { useEffect, useMemo, useRef, useState } from "react"
import { ChevronDown, ChevronRight, Folder } from "lucide-react"
import { FileTypeIcon } from "@/components/ui/file-type-icon"
import { Badge } from "@/components/ui/badge"
import { ScrollArea } from "@/components/ui/scroll-area"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import { joinPath, normalizePath } from "@/lib/path-utils"
import { readTimelineIndex, type TimelineFileRecord } from "@/lib/timeline-index"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import { useTimelineGenerationStore } from "@/stores/timeline-generation-store"

interface Props {
  selectedFile: string | null
  onFileSelect: (path: string) => void
}

interface TimelineFileNode {
  type: "file"
  key: string
  name: string
  relativePath: string
  absolutePath: string
  processedAt: string
  eventsExtracted: number
}

interface TimelineDirectoryNode {
  type: "directory"
  key: string
  name: string
  children: TimelineTreeNode[]
  fileCount: number
  eventCount: number
}

type TimelineTreeNode = TimelineDirectoryNode | TimelineFileNode

interface MutableDirectoryNode {
  key: string
  name: string
  directories: Map<string, MutableDirectoryNode>
  files: TimelineFileNode[]
}

function createMutableDirectoryNode(key: string, name: string): MutableDirectoryNode {
  return {
    key,
    name,
    directories: new Map(),
    files: [],
  }
}

function finalizeDirectoryNode(node: MutableDirectoryNode): TimelineDirectoryNode {
  const directories = [...node.directories.values()]
    .sort((left, right) => left.name.localeCompare(right.name, "zh-CN"))
    .map(finalizeDirectoryNode)
  const files = [...node.files].sort((left, right) => left.name.localeCompare(right.name, "zh-CN"))
  const children: TimelineTreeNode[] = [...directories, ...files]

  return {
    type: "directory",
    key: node.key,
    name: node.name,
    children,
    fileCount: children.reduce((sum, child) => sum + (child.type === "file" ? 1 : child.fileCount), 0),
    eventCount: children.reduce((sum, child) => (
      sum + (child.type === "file" ? child.eventsExtracted : child.eventCount)
    ), 0),
  }
}

function buildTimelineTree(casePath: string, records: TimelineFileRecord[]): TimelineTreeNode[] {
  const root = createMutableDirectoryNode("root", "")

  for (const record of records) {
    const segments = normalizePath(record.relativePath).split("/").filter(Boolean)
    if (segments.length === 0) {
      continue
    }

    const fileName = segments.at(-1)!
    let current = root
    let currentPath = ""

    for (const segment of segments.slice(0, -1)) {
      currentPath = currentPath ? `${currentPath}/${segment}` : segment
      const existing = current.directories.get(segment)

      if (existing) {
        current = existing
        continue
      }

      const next = createMutableDirectoryNode(currentPath, segment)
      current.directories.set(segment, next)
      current = next
    }

    current.files.push({
      type: "file",
      key: record.relativePath,
      name: fileName,
      relativePath: record.relativePath,
      absolutePath: normalizePath(joinPath(casePath, record.relativePath)),
      processedAt: record.processedAt,
      eventsExtracted: record.eventsExtracted,
    })
  }

  const directories = [...root.directories.values()]
    .sort((left, right) => left.name.localeCompare(right.name, "zh-CN"))
    .map(finalizeDirectoryNode)
  const files = [...root.files].sort((left, right) => left.name.localeCompare(right.name, "zh-CN"))

  return [...directories, ...files]
}

function collectDirectoryKeys(nodes: TimelineTreeNode[]): string[] {
  return nodes.flatMap((node) => (
    node.type === "directory"
      ? [node.key, ...collectDirectoryKeys(node.children)]
      : []
  ))
}

function findAncestorKeys(nodes: TimelineTreeNode[], targetFile: string): string[] {
  for (const node of nodes) {
    if (node.type === "file") {
      if (node.absolutePath === targetFile) {
        return []
      }
      continue
    }

    const childMatch = findAncestorKeys(node.children, targetFile)
    if (node.children.some((child) => child.type === "file" && child.absolutePath === targetFile) || childMatch.length > 0) {
      return [node.key, ...childMatch]
    }
  }

  return []
}

function TimelineTreeItem({
  node,
  depth,
  expandedKeys,
  selectedFile,
  onToggle,
  onFileSelect,
}: {
  node: TimelineTreeNode
  depth: number
  expandedKeys: Set<string>
  selectedFile: string | null
  onToggle: (key: string) => void
  onFileSelect: (path: string) => void
}) {
  if (node.type === "directory") {
    const paddingLeft = 8 + depth * 16
    const isExpanded = expandedKeys.has(node.key)

    return (
      <div>
        <Button unstyled
          variant="ghost"
          type="button"
          onClick={() => onToggle(node.key)}
          className="flex w-full items-center gap-1 rounded-md py-1.5 pr-2 text-left text-sm text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
          style={{ paddingLeft }}
        >
          {isExpanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
          )}
          <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <TruncatedTextTooltip
            text={node.name}
            className="min-w-0 flex-1 text-xs font-medium"
            tooltipClassName="max-w-md"
            side="right"
            align="start"
          />
          <Badge
            variant={node.eventCount === 0 ? "muted" : "primary"}
            size="xs"
            className="shrink-0"
          >
            {node.eventCount}
          </Badge>
        </Button>

        {isExpanded ? (
          <div className="space-y-px">
            {node.children.map((child) => (
              <TimelineTreeItem
                key={child.key}
                node={child}
                depth={depth + 1}
                expandedKeys={expandedKeys}
                selectedFile={selectedFile}
                onToggle={onToggle}
                onFileSelect={onFileSelect}
              />
            ))}
          </div>
        ) : null}
      </div>
    )
  }

  const isSelected = selectedFile === node.absolutePath
  const filePaddingLeft = 8 + Math.max(0, depth - 1) * 16

  return (
    <Button unstyled
      variant="ghost"
      type="button"
      onClick={() => onFileSelect(node.absolutePath)}
      className={cn(
        "w-full rounded-md py-1.5 pr-2 text-left transition-[background-color,color,transform,box-shadow] hover:bg-surface-hover",
        isSelected &&
          "-translate-y-px bg-selected-surface shadow-[0_1px_2px_rgb(37_38_34_/_10%)]",
      )}
      style={{ paddingLeft: filePaddingLeft }}
    >
      <div className="flex items-start gap-1">
        <span className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <FileTypeIcon filePath={node.absolutePath} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <TruncatedTextTooltip
            text={node.name}
            className="text-xs font-medium text-foreground"
            tooltipClassName="max-w-md"
            side="right"
            align="start"
          />
          <div className="mt-0.5 flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              {node.processedAt.replace("T", " ").slice(0, 16)}
            </span>
            <Badge
              variant={node.eventsExtracted === 0 ? "muted" : "primary"}
              size="xs"
              className="shrink-0"
            >
              {node.eventsExtracted}
            </Badge>
          </div>
        </div>
      </div>
    </Button>
  )
}

export function TimelineStatusSidebar({ selectedFile, onFileSelect }: Props) {
  const currentCase = useAppStore((state) => state.currentCase)
  const progress = useTimelineGenerationStore((state) => state.progress)
  const [records, setRecords] = useState<TimelineFileRecord[]>([])
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set())
  const didInitializeExpandedKeysRef = useRef(false)

  async function load() {
    if (!currentCase) {
      setRecords([])
      return
    }

    const index = await readTimelineIndex(currentCase.path)
    setRecords(
      [...index.processedFiles].sort((left, right) => right.processedAt.localeCompare(left.processedAt)),
    )
  }

  useEffect(() => {
    void load()
  }, [currentCase?.path])

  useEffect(() => {
    if (progress?.status === "done") {
      void load()
    }
  }, [progress?.status])

  const tree = useMemo(() => (
    currentCase ? buildTimelineTree(currentCase.path, records) : []
  ), [currentCase, records])

  useEffect(() => {
    didInitializeExpandedKeysRef.current = false
    setExpandedKeys(new Set())
  }, [currentCase?.path])

  useEffect(() => {
    const validKeys = new Set(collectDirectoryKeys(tree))

    setExpandedKeys((current) => {
      const next = new Set([...current].filter((key) => validKeys.has(key)))
      if (!didInitializeExpandedKeysRef.current && validKeys.size > 0) {
        didInitializeExpandedKeysRef.current = true
        return new Set(validKeys)
      }
      return next
    })
  }, [tree])

  useEffect(() => {
    if (!selectedFile) {
      return
    }

    const ancestors = findAncestorKeys(tree, selectedFile)
    if (ancestors.length === 0) {
      return
    }

    setExpandedKeys((current) => new Set([...current, ...ancestors]))
  }, [selectedFile, tree])

  if (!currentCase) {
    return (
      <div className="flex h-full items-center justify-center px-4 text-center text-sm text-muted-foreground">
        未打开案件
      </div>
    )
  }

  const totalEvents = records.reduce((sum, record) => sum + record.eventsExtracted, 0)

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

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        时间线状态
      </div>
      <div className="border-b px-3 py-2 text-xs text-muted-foreground">
        已处理 {records.length} 个文件 · 共 {totalEvents} 条事件
      </div>
      {records.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-4 text-center text-sm text-muted-foreground">
          暂无已处理文件
        </div>
      ) : (
        <ScrollArea className="flex-1">
          <div className="space-y-px p-2">
            {tree.map((node) => (
              <TimelineTreeItem
                key={node.key}
                node={node}
                depth={0}
                expandedKeys={expandedKeys}
                selectedFile={selectedFile}
                onToggle={toggleExpanded}
                onFileSelect={onFileSelect}
              />
            ))}
          </div>
        </ScrollArea>
      )}
    </div>
  )
}
