import { useEffect, useState } from "react"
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

export function TimelineStatusSidebar({ selectedFile, onFileSelect }: Props) {
  const currentCase = useAppStore((state) => state.currentCase)
  const progress = useTimelineGenerationStore((state) => state.progress)
  const [records, setRecords] = useState<TimelineFileRecord[]>([])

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

  if (!currentCase) {
    return (
      <div className="flex h-full items-center justify-center px-4 text-center text-sm text-muted-foreground">
        未打开案件
      </div>
    )
  }

  const totalEvents = records.reduce((sum, record) => sum + record.eventsExtracted, 0)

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
            {records.map((record) => {
              const absolutePath = normalizePath(joinPath(currentCase.path, record.relativePath))
              const isSelected = selectedFile === absolutePath

              return (
                <button
                  key={record.relativePath}
                  type="button"
                  onClick={() => onFileSelect(absolutePath)}
                  className={cn(
                    "w-full rounded-md px-2 py-2 text-left transition-colors hover:bg-accent/50",
                    isSelected && "bg-accent",
                  )}
                >
                  <TruncatedTextTooltip
                    text={record.relativePath}
                    className="text-xs font-medium text-foreground"
                    tooltipClassName="max-w-md"
                    side="right"
                  />
                  <div className="mt-0.5 flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">
                      {record.processedAt.replace("T", " ").slice(0, 16)}
                    </span>
                    <span
                      className={cn(
                        "text-xs",
                        record.eventsExtracted === 0 ? "text-muted-foreground" : "text-foreground",
                      )}
                    >
                      {record.eventsExtracted} 条
                    </span>
                  </div>
                </button>
              )
            })}
          </div>
        </ScrollArea>
      )}
    </div>
  )
}
