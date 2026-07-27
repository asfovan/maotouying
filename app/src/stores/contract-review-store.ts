import { create } from "zustand"
import { registerAuthenticationRuntimeStopHandler } from "@/lib/auth-runtime"
import type { ContractReviewPhase } from "@/components/contract-review/contract-review-progress"
import type { ContractReviewHistoryRecord } from "@/lib/contract-review-history"
import {
  DEFAULT_CONTRACT_REVIEW_CONFIG,
  type ContractReviewConfig,
  type ContractReviewResult,
} from "@/lib/contract-review-prompts"

interface ContractReviewState {
  phase: ContractReviewPhase
  // The file path this review session belongs to — persists across remounts
  // so the useEffect can tell "same file, don't reset" from "new file, reset".
  reviewFilePath: string | null
  config: ContractReviewConfig
  result: ContractReviewResult | null
  reviewedAt: Date | null
  error: string | null
  progressMessage: string
  sourceText: string
  abortController: AbortController | null
}

interface ContractReviewActions {
  setConfig: (config: ContractReviewConfig) => void
  setPhase: (phase: ContractReviewPhase) => void
  setProgressMessage: (msg: string) => void
  setSourceText: (text: string) => void
  setResult: (result: ContractReviewResult, reviewedAt: Date) => void
  setError: (error: string) => void
  setAbortController: (controller: AbortController | null) => void
  loadFromHistory: (record: ContractReviewHistoryRecord) => void
  cancel: () => void
  resetForNewFile: (filePath: string) => void
  retryFromConfig: () => void
}

const DEFAULT_STATE: ContractReviewState = {
  phase: "idle",
  reviewFilePath: null,
  config: DEFAULT_CONTRACT_REVIEW_CONFIG,
  result: null,
  reviewedAt: null,
  error: null,
  progressMessage: "",
  sourceText: "",
  abortController: null,
}

export const useContractReviewStore = create<ContractReviewState & ContractReviewActions>((set, get) => ({
  ...DEFAULT_STATE,

  setConfig: (config) => set({ config }),
  setPhase: (phase) => set({ phase }),
  setProgressMessage: (progressMessage) => set({ progressMessage }),
  setSourceText: (sourceText) => set({ sourceText }),
  setResult: (result, reviewedAt) =>
    set({ result, reviewedAt, phase: "done", progressMessage: "合同审查已完成", abortController: null }),
  setError: (error) => set({ error, phase: "error", abortController: null }),
  setAbortController: (abortController) => set({ abortController }),
  loadFromHistory: (record) =>
    set({
      reviewFilePath: record.contractFilePath,
      phase: "done",
      config: record.config,
      result: record.result,
      reviewedAt: new Date(record.reviewedAt),
      error: null,
      progressMessage: "",
      sourceText: "",
      abortController: null,
    }),

  cancel: () => {
    get().abortController?.abort()
    set({ abortController: null, phase: "configuring" })
  },

  resetForNewFile: (filePath) =>
    set({
      ...DEFAULT_STATE,
      reviewFilePath: filePath,
      // Preserve config so the user doesn't have to re-select contract type every time
      config: get().config,
      phase: "configuring",
    }),

  retryFromConfig: () => set({ phase: "configuring", error: null }),
}))

export function isAnalyzingPhase(phase: ContractReviewPhase): boolean {
  return (
    phase === "analyzing_elements" ||
    phase === "analyzing_risks" ||
    phase === "analyzing_summary"
  )
}

registerAuthenticationRuntimeStopHandler((message) => {
  const state = useContractReviewStore.getState()
  if (!state.abortController) return
  state.abortController.abort()
  useContractReviewStore.setState({
    abortController: null,
    phase: "error",
    error: message,
    progressMessage: "已取消",
  })
})
