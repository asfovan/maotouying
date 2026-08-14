import { FileSearch } from "lucide-react"
import type { MessagePart } from "@/lib/message-parts"
import { ChatResultCard } from "@/components/chat/blocks/chat-result-card"
import {
  ContractReviewResultCard,
  DegradedContractReviewResultCard,
} from "@/components/chat/cards/contract-review-result-card"
import {
  DegradedTimelineEventsCard,
  TimelineEventsCard,
} from "@/components/chat/cards/timeline-events-card"
import { useAnalysisResultStore } from "@/stores/analysis-result-store"
import type { AnalysisData } from "@/stores/analysis-result-store"

interface AnalysisResultPartProps {
  part: Extract<MessagePart, { type: "analysis_result" }>
}

function UnknownAnalysisResultCard({ summary }: { summary: string }) {
  return (
    <ChatResultCard icon={FileSearch} title="分析结果">
      <p className="whitespace-pre-wrap leading-6 text-muted-foreground">
        {summary || "当前版本暂不支持展示这类分析结果详情。"}
      </p>
    </ChatResultCard>
  )
}

export function AnalysisResultPart({ part }: AnalysisResultPartProps) {
  const record = useAnalysisResultStore((state) => state.get(part.resultId))
  const persistedData = (
    part.payload
    && typeof part.payload === "object"
    && "type" in part.payload
  )
    ? part.payload as AnalysisData
    : undefined
  const data = record?.data ?? persistedData

  if (!data) {
    if (part.analysisType === "contract_review") {
      return <DegradedContractReviewResultCard summary={part.summary} />
    }
    if (part.analysisType === "timeline_extraction") {
      return <DegradedTimelineEventsCard summary={part.summary} />
    }
    return <UnknownAnalysisResultCard summary={part.summary} />
  }

  switch (part.analysisType) {
    case "contract_review":
      return data.type === "contract_review"
        ? <ContractReviewResultCard data={data} />
        : <UnknownAnalysisResultCard summary={part.summary} />
    case "timeline_extraction":
      return data.type === "timeline_extraction"
        ? <TimelineEventsCard data={data} />
        : <UnknownAnalysisResultCard summary={part.summary} />
    default:
      return <UnknownAnalysisResultCard summary={part.summary} />
  }
}
