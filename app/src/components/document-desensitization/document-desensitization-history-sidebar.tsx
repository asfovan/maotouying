import { Button } from "@/components/ui/button"
import { useEffect, useState } from "react"
import { Trash2 } from "lucide-react"
import { ScrollArea } from "@/components/ui/scroll-area"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import {
  deleteDocumentDesensitizationRecord,
  readDocumentDesensitizationHistory,
  type DocumentDesensitizationHistoryRecord,
} from "@/lib/document-desensitization-history"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import {
  isDocumentDesensitizingPhase,
  useDocumentDesensitizationStore,
} from "@/stores/document-desensitization-store"
import { showToast } from "@/stores/toast-store"

function formatDesensitizedAt(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return value.replace("T", " ").slice(0, 16)
  }

  return date.toLocaleString("zh-CN", { hour12: false })
}

export function DocumentDesensitizationHistorySidebar() {
  const currentCase = useAppStore((state) => state.currentCase)
  const setDocumentDesensitizationFile = useAppStore(
    (state) => state.setDocumentDesensitizationFile,
  )
  const documentDesensitizationFile = useAppStore((state) => state.documentDesensitizationFile)
  const phase = useDocumentDesensitizationStore((state) => state.phase)
  const loadFromHistory = useDocumentDesensitizationStore((state) => state.loadFromHistory)

  const [records, setRecords] = useState<DocumentDesensitizationHistoryRecord[]>([])
  const isRunning = isDocumentDesensitizingPhase(phase)

  async function load() {
    if (!currentCase) {
      setRecords([])
      return
    }

    const index = await readDocumentDesensitizationHistory(currentCase.path)
    setRecords([...index.records].reverse())
  }

  useEffect(() => {
    void load()
  }, [currentCase?.path])

  useEffect(() => {
    if (phase === "done") {
      void load()
    }
  }, [phase])

  async function handleDelete(id: string) {
    if (!currentCase) {
      return
    }

    await deleteDocumentDesensitizationRecord(currentCase.path, id)
    void load()
  }

  function handleSelect(record: DocumentDesensitizationHistoryRecord) {
    if (isRunning) {
      showToast("文档脱敏进行中，请待完成后再查看历史记录", "warning")
      return
    }

    loadFromHistory(record)
    setDocumentDesensitizationFile(record.sourceFilePath)
  }

  if (!currentCase) {
    return (
      <div className="flex h-full items-center justify-center px-4 text-center text-sm text-muted-foreground">
        未打开案件
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        历史脱敏记录
      </div>
      {records.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-4 py-6 text-center text-sm text-muted-foreground">
          暂无记录。请在材料面板右键文档文件，选择"文档脱敏"发起第一次处理。
        </div>
      ) : (
        <ScrollArea
          className="flex-1"
          onClick={isRunning ? () => showToast("文档脱敏进行中，请待完成后再查看历史记录", "warning") : undefined}
        >
          <div className={cn("space-y-px p-2", isRunning && "pointer-events-none opacity-60")}>
            {records.map((record) => {
              const isSelected = documentDesensitizationFile === record.sourceFilePath

              return (
                <div
                  key={record.id}
                  className={cn(
                    "group relative cursor-pointer rounded-md px-2 py-2 transition-[background-color,color,transform,box-shadow] hover:bg-surface-hover",
                    isSelected &&
                      "-translate-y-px bg-selected-surface shadow-[0_1px_2px_rgb(37_38_34_/_10%)]",
                  )}
                  onClick={() => handleSelect(record)}
                  role="button"
                  tabIndex={isRunning ? -1 : 0}
                  aria-disabled={isRunning}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault()
                      handleSelect(record)
                    }
                  }}
                >
                  <TruncatedTextTooltip
                    text={record.sourceFileName}
                    className="pr-6 text-xs font-medium text-foreground"
                    tooltipClassName="max-w-md"
                    side="right"
                    align="start"
                  />
                  <div className="mt-0.5 flex items-center gap-2">
                    <span className="text-xs font-medium text-emphasis">
                      {record.replacementCount} 处替换
                    </span>
                    <span className="text-xs text-muted-foreground">
                      · {record.fieldCount} 个字段
                    </span>
                  </div>
                  {record.customFieldCount > 0 ? (
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      自定义字段 {record.customFieldCount} 个
                    </div>
                  ) : null}
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {formatDesensitizedAt(record.desensitizedAt)}
                  </div>
                  <Button unstyled
                    variant="ghost"
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation()
                      void handleDelete(record.id)
                    }}
                    className="absolute right-2 top-2 hidden rounded p-0.5 text-muted-foreground transition-colors hover:text-destructive group-hover:flex"
                    tooltip="删除记录"
                    aria-label="删除记录"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              )
            })}
          </div>
        </ScrollArea>
      )}
    </div>
  )
}
