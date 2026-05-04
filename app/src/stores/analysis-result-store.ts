import { create } from "zustand"
import type {
  ContractReviewTaskInput,
  ContractReviewTaskResult,
} from "@/lib/contract-review-task"
import type {
  TimelineExtractionTaskInput,
  TimelineExtractionTaskResult,
} from "@/lib/timeline-task"
import type { AnalysisType } from "@/lib/message-parts"

export interface ContractReviewAnalysisData {
  type: "contract_review"
  taskInput: ContractReviewTaskInput
  result: ContractReviewTaskResult
  sourceFilePath: string
  sourceFileSha256?: string
}

export interface TimelineExtractionAnalysisData {
  type: "timeline_extraction"
  taskInput: TimelineExtractionTaskInput
  result: TimelineExtractionTaskResult
  casePath: string
}

export type AnalysisData = ContractReviewAnalysisData | TimelineExtractionAnalysisData

export interface AnalysisResultRecord {
  resultId: string
  conversationId: string
  messageId: string
  analysisType: AnalysisType
  data: AnalysisData
  createdAt: number
}

interface AnalysisResultStore {
  byId: Map<string, AnalysisResultRecord>
  byConversation: Map<string, string[]>
  add: (record: AnalysisResultRecord) => void
  get: (resultId: string) => AnalysisResultRecord | undefined
  removeConversation: (conversationId: string) => void
  reset: () => void
}

const MAX_ANALYSIS_RESULTS = 100

function removeRecord(
  byId: Map<string, AnalysisResultRecord>,
  byConversation: Map<string, string[]>,
  resultId: string,
) {
  const record = byId.get(resultId)
  if (!record) {
    return
  }

  byId.delete(resultId)
  const ids = byConversation.get(record.conversationId)?.filter((id) => id !== resultId) ?? []
  if (ids.length > 0) {
    byConversation.set(record.conversationId, ids)
  } else {
    byConversation.delete(record.conversationId)
  }
}

export const useAnalysisResultStore = create<AnalysisResultStore>((set, get) => ({
  byId: new Map(),
  byConversation: new Map(),

  add: (record) =>
    set((state) => {
      const byId = new Map(state.byId)
      const byConversation = new Map(state.byConversation)
      removeRecord(byId, byConversation, record.resultId)

      byId.set(record.resultId, record)
      byConversation.set(record.conversationId, [
        ...(byConversation.get(record.conversationId) ?? []),
        record.resultId,
      ])

      while (byId.size > MAX_ANALYSIS_RESULTS) {
        const oldestResultId = byId.keys().next().value as string | undefined
        if (!oldestResultId) {
          break
        }
        removeRecord(byId, byConversation, oldestResultId)
      }

      return { byId, byConversation }
    }),

  get: (resultId) => get().byId.get(resultId),

  removeConversation: (conversationId) =>
    set((state) => {
      const byId = new Map(state.byId)
      const byConversation = new Map(state.byConversation)
      for (const resultId of byConversation.get(conversationId) ?? []) {
        byId.delete(resultId)
      }
      byConversation.delete(conversationId)
      return { byId, byConversation }
    }),

  reset: () => set({ byId: new Map(), byConversation: new Map() }),
}))
