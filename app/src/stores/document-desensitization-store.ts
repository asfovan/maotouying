import { create } from "zustand"
import type { DocumentDesensitizationPhase } from "@/components/document-desensitization/document-desensitization-progress"
import type { DocumentDesensitizationHistoryRecord } from "@/lib/document-desensitization-history"
import {
  DEFAULT_DOCUMENT_DESENSITIZATION_CONFIG,
  type DocumentDesensitizationConfig,
  type DocumentDesensitizationResult,
} from "@/lib/document-desensitization-prompts"

interface DocumentDesensitizationState {
  phase: DocumentDesensitizationPhase
  documentFilePath: string | null
  config: DocumentDesensitizationConfig
  result: DocumentDesensitizationResult | null
  desensitizedAt: Date | null
  error: string | null
  progressMessage: string
  sourceText: string
  abortController: AbortController | null
  startedAt: number | null
  durationMs: number | null
}

interface DocumentDesensitizationActions {
  setConfig: (config: DocumentDesensitizationConfig) => void
  setPhase: (phase: DocumentDesensitizationPhase) => void
  setProgressMessage: (message: string) => void
  setSourceText: (text: string) => void
  setResult: (result: DocumentDesensitizationResult, desensitizedAt: Date) => void
  setError: (error: string) => void
  setAbortController: (controller: AbortController | null) => void
  startRun: (filePath: string, controller: AbortController, startedAt: number) => void
  loadFromHistory: (record: DocumentDesensitizationHistoryRecord) => void
  cancel: () => void
  resetForNewFile: (filePath: string) => void
  resetToConfig: () => void
  retryFromConfig: () => void
}

const DEFAULT_STATE: DocumentDesensitizationState = {
  phase: "idle",
  documentFilePath: null,
  config: DEFAULT_DOCUMENT_DESENSITIZATION_CONFIG,
  result: null,
  desensitizedAt: null,
  error: null,
  progressMessage: "",
  sourceText: "",
  abortController: null,
  startedAt: null,
  durationMs: null,
}

export const useDocumentDesensitizationStore = create<
  DocumentDesensitizationState & DocumentDesensitizationActions
>((set, get) => ({
  ...DEFAULT_STATE,

  setConfig: (config) => set({ config }),
  setPhase: (phase) => set({ phase }),
  setProgressMessage: (progressMessage) => set({ progressMessage }),
  setSourceText: (sourceText) => set({ sourceText }),
  setResult: (result, desensitizedAt) => {
    const startedAt = get().startedAt
    const durationMs = result.durationMs ?? (startedAt ? Date.now() - startedAt : null)
    set({
      result: durationMs === null ? result : { ...result, durationMs },
      desensitizedAt,
      phase: "done",
      progressMessage: "文档脱敏已完成",
      abortController: null,
      durationMs,
    })
  },
  setError: (error) => {
    const startedAt = get().startedAt
    set({
      error,
      phase: "error",
      abortController: null,
      durationMs: startedAt ? Date.now() - startedAt : get().durationMs,
    })
  },
  setAbortController: (abortController) => set({ abortController }),
  startRun: (filePath, abortController, startedAt) =>
    set({
      ...DEFAULT_STATE,
      documentFilePath: filePath,
      config: get().config,
      phase: "reading",
      progressMessage: "正在读取文档正文...",
      abortController,
      startedAt,
      durationMs: null,
    }),
  loadFromHistory: (record) =>
    set({
      documentFilePath: record.sourceFilePath,
      phase: "done",
      config: record.config,
      result: {
        ...record.result,
        organizedSourcePath: record.result.organizedSourcePath ?? record.organizedSourcePath,
        organizedSourceReused: record.result.organizedSourceReused ?? record.organizedSourceReused,
      },
      desensitizedAt: new Date(record.desensitizedAt),
      error: null,
      progressMessage: "",
      sourceText: "",
      abortController: null,
      startedAt: null,
      durationMs: record.durationMs ?? record.result.durationMs ?? null,
    }),
  cancel: () => {
    const startedAt = get().startedAt
    get().abortController?.abort()
    set({
      abortController: null,
      phase: "configuring",
      progressMessage: "已停止文档脱敏",
      durationMs: startedAt ? Date.now() - startedAt : get().durationMs,
    })
  },
  resetForNewFile: (filePath) =>
    set({
      ...DEFAULT_STATE,
      documentFilePath: filePath,
      config: get().config,
      phase: "configuring",
    }),
  resetToConfig: () => {
    get().abortController?.abort()
    set({
      ...DEFAULT_STATE,
      config: get().config,
      phase: "configuring",
    })
  },
  retryFromConfig: () => set({ phase: "configuring", error: null }),
}))

export function isDocumentDesensitizingPhase(phase: DocumentDesensitizationPhase): boolean {
  return phase === "reading" || phase === "redacting" || phase === "organizing" || phase === "saving"
}
