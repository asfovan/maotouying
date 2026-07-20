import { Button } from "@/components/ui/button"
import { useEffect, useState } from "react"
import { Trash2 } from "lucide-react"
import { ScrollArea } from "@/components/ui/scroll-area"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import {
  deleteContractReviewRecord,
  readContractReviewHistory,
  type ContractReviewHistoryRecord,
} from "@/lib/contract-review-history"
import {
  CONTRACT_PERSPECTIVE_LABELS,
  CONTRACT_TYPE_LABELS,
} from "@/lib/contract-review-prompts"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/stores/app-store"
import { useContractReviewStore } from "@/stores/contract-review-store"

const RISK_LABEL: Record<ContractReviewHistoryRecord["overallAssessment"], string> = {
  high_risk: "高风险",
  medium_risk: "中等风险",
  low_risk: "低风险",
}

const RISK_CLASS: Record<ContractReviewHistoryRecord["overallAssessment"], string> = {
  high_risk: "text-destructive",
  medium_risk: "text-amber-500",
  low_risk: "text-green-600",
}

function formatReviewedAt(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return value.replace("T", " ").slice(0, 16)
  }

  return date.toLocaleString("zh-CN", { hour12: false })
}

export function ContractReviewHistorySidebar() {
  const currentCase = useAppStore((state) => state.currentCase)
  const setContractReviewFile = useAppStore((state) => state.setContractReviewFile)
  const contractReviewFile = useAppStore((state) => state.contractReviewFile)
  const phase = useContractReviewStore((state) => state.phase)
  const loadFromHistory = useContractReviewStore((state) => state.loadFromHistory)

  const [records, setRecords] = useState<ContractReviewHistoryRecord[]>([])

  async function load() {
    if (!currentCase) {
      setRecords([])
      return
    }

    const index = await readContractReviewHistory(currentCase.path)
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

    await deleteContractReviewRecord(currentCase.path, id)
    void load()
  }

  function handleSelect(record: ContractReviewHistoryRecord) {
    loadFromHistory(record)
    setContractReviewFile(record.contractFilePath)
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
        历史审查记录
      </div>
      {records.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-4 py-6 text-center text-sm text-muted-foreground">
          暂无记录。请在材料面板右键 PDF / DOCX 合同文件，选择"合同审查"发起第一次审查。
        </div>
      ) : (
        <ScrollArea className="flex-1">
          <div className="space-y-px p-2">
            {records.map((record) => {
              const isSelected = contractReviewFile === record.contractFilePath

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
                  tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault()
                      handleSelect(record)
                    }
                  }}
                >
                  <TruncatedTextTooltip
                    text={record.contractFileName}
                    className="pr-6 text-xs font-medium text-foreground"
                    tooltipClassName="max-w-md"
                    side="right"
                    align="start"
                  />
                  <div className="mt-0.5 flex items-center gap-2">
                    <span className={cn("text-xs font-medium", RISK_CLASS[record.overallAssessment])}>
                      {RISK_LABEL[record.overallAssessment]}
                    </span>
                    <span className="text-xs text-muted-foreground">· {record.riskCount} 项风险</span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                    <span>{CONTRACT_TYPE_LABELS[record.contractType]}</span>
                    <span>·</span>
                    <span>{CONTRACT_PERSPECTIVE_LABELS[record.perspective]}</span>
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {formatReviewedAt(record.reviewedAt)}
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
