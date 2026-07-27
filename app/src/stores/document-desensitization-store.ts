import { create } from "zustand"
import { registerAuthenticationRuntimeStopHandler } from "@/lib/auth-runtime"
import type { DocumentDesensitizationPhase } from "@/components/document-desensitization/document-desensitization-progress"
import type { DocumentDesensitizationHistoryRecord } from "@/lib/document-desensitization-history"
import {
  flushDocumentDesensitizationConfigPersistence,
  loadDocumentDesensitizationConfig,
  normalizeDocumentDesensitizationConfig,
  queueDocumentDesensitizationConfigSave,
  snapshotDocumentDesensitizationConfig,
} from "@/lib/document-desensitization-config"
import {
  DEFAULT_DOCUMENT_DESENSITIZATION_CONFIG,
  type DocumentDesensitizationConfig,
  type DocumentDesensitizationResult,
} from "@/lib/document-desensitization-prompts"

export interface DocumentDesensitizationHistoryReplacementTarget {
  recordId: string
  outputPath?: string
}

type GlobalConfigSaveStatus = "idle" | "loading" | "saving" | "saved" | "error"

interface DocumentDesensitizationState {
  phase: DocumentDesensitizationPhase
  documentFilePath: string | null
  globalConfig: DocumentDesensitizationConfig
  globalConfigUserId: number | null
  globalConfigSaveStatus: GlobalConfigSaveStatus
  runConfigSnapshot: DocumentDesensitizationConfig | null
  resultConfigSnapshot: DocumentDesensitizationConfig | null
  activeHistoryRecordId: string | null
  pendingRunConfigSnapshot: DocumentDesensitizationConfig | null
  pendingHistoryReplacement: DocumentDesensitizationHistoryReplacementTarget | null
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
  loadGlobalConfig: (userId: number) => Promise<void>
  ensureGlobalConfig: (userId: number) => Promise<DocumentDesensitizationConfig>
  flushGlobalConfig: () => Promise<void>
  clearForAccountChange: () => void
  setGlobalConfig: (config: DocumentDesensitizationConfig) => void
  prepareNewRun: () => void
  prepareHistoryReplacement: () => boolean
  setPhase: (phase: DocumentDesensitizationPhase) => void
  setProgressMessage: (message: string) => void
  setSourceText: (text: string) => void
  setResult: (
    result: DocumentDesensitizationResult,
    desensitizedAt: Date,
    historyRecordId: string,
  ) => void
  setError: (error: string) => void
  restoreAfterReplacementFailure: () => void
  setAbortController: (controller: AbortController | null) => void
  startRun: (
    filePath: string,
    controller: AbortController,
    startedAt: number,
    configSnapshot: DocumentDesensitizationConfig,
    replacementTarget: DocumentDesensitizationHistoryReplacementTarget | null,
  ) => void
  loadFromHistory: (record: DocumentDesensitizationHistoryRecord) => void
  cancel: () => void
  resetForNewFile: (filePath: string) => void
  resetToConfig: () => void
  resetToHome: () => void
  retryFromConfig: () => void
}

function defaultGlobalConfig() {
  return snapshotDocumentDesensitizationConfig(DEFAULT_DOCUMENT_DESENSITIZATION_CONFIG)
}

function createTransientState() {
  return {
    phase: "idle" as DocumentDesensitizationPhase,
    documentFilePath: null,
    runConfigSnapshot: null,
    resultConfigSnapshot: null,
    activeHistoryRecordId: null,
    pendingRunConfigSnapshot: null,
    pendingHistoryReplacement: null,
    result: null,
    desensitizedAt: null,
    error: null,
    progressMessage: "",
    sourceText: "",
    abortController: null,
    startedAt: null,
    durationMs: null,
  }
}

const DEFAULT_STATE: DocumentDesensitizationState = {
  ...createTransientState(),
  globalConfig: defaultGlobalConfig(),
  globalConfigUserId: null,
  globalConfigSaveStatus: "idle",
}

let globalConfigLoadGeneration = 0
let globalConfigSaveRevision = 0
let activeGlobalConfigLoad: { userId: number; promise: Promise<void> } | null = null

export const useDocumentDesensitizationStore = create<
  DocumentDesensitizationState & DocumentDesensitizationActions
>((set, get) => ({
  ...DEFAULT_STATE,

  loadGlobalConfig: (userId) => {
    if (activeGlobalConfigLoad?.userId === userId) {
      return activeGlobalConfigLoad.promise
    }

    const generation = ++globalConfigLoadGeneration
    const run = (async () => {
      await flushDocumentDesensitizationConfigPersistence()
      if (generation !== globalConfigLoadGeneration) return

      get().abortController?.abort()
      set({
        ...createTransientState(),
        globalConfig: defaultGlobalConfig(),
        globalConfigUserId: userId,
        globalConfigSaveStatus: "loading",
      })

      try {
        const globalConfig = await loadDocumentDesensitizationConfig(userId)
        if (generation !== globalConfigLoadGeneration || get().globalConfigUserId !== userId) {
          return
        }
        set({ globalConfig, globalConfigSaveStatus: "saved" })
      } catch (error) {
        if (generation !== globalConfigLoadGeneration || get().globalConfigUserId !== userId) {
          return
        }
        console.error("Failed to load document desensitization config:", error)
        set({ globalConfig: defaultGlobalConfig(), globalConfigSaveStatus: "error" })
      }
    })()
    let tracked: Promise<void>
    tracked = run.finally(() => {
      if (activeGlobalConfigLoad?.promise === tracked) {
        activeGlobalConfigLoad = null
      }
    })
    activeGlobalConfigLoad = { userId, promise: tracked }
    return tracked
  },
  ensureGlobalConfig: async (userId) => {
    let state = get()
    const ready = state.globalConfigUserId === userId
      && state.globalConfigSaveStatus !== "idle"
      && state.globalConfigSaveStatus !== "loading"
    if (!ready) {
      await get().loadGlobalConfig(userId)
      state = get()
    }

    if (
      state.globalConfigUserId !== userId
      || state.globalConfigSaveStatus === "idle"
      || state.globalConfigSaveStatus === "loading"
    ) {
      throw new Error("本账号的文档脱敏全局配置尚未加载完成。")
    }

    return snapshotDocumentDesensitizationConfig(state.globalConfig)
  },
  flushGlobalConfig: () => flushDocumentDesensitizationConfigPersistence(),
  clearForAccountChange: () => {
    globalConfigLoadGeneration += 1
    activeGlobalConfigLoad = null
    get().abortController?.abort()
    set({
      ...createTransientState(),
      globalConfig: defaultGlobalConfig(),
      globalConfigUserId: null,
      globalConfigSaveStatus: "idle",
    })
  },
  setGlobalConfig: (config) => {
    const globalConfig = normalizeDocumentDesensitizationConfig(config)
    const userId = get().globalConfigUserId
    set({
      globalConfig,
      globalConfigSaveStatus: userId === null ? "idle" : "saving",
    })
    if (userId === null) return

    const revision = ++globalConfigSaveRevision
    void queueDocumentDesensitizationConfigSave(userId, globalConfig).then(
      () => {
        if (
          revision === globalConfigSaveRevision
          && get().globalConfigUserId === userId
        ) {
          set({ globalConfigSaveStatus: "saved" })
        }
      },
      (error) => {
        console.error("Failed to save document desensitization config:", error)
        if (
          revision === globalConfigSaveRevision
          && get().globalConfigUserId === userId
        ) {
          set({ globalConfigSaveStatus: "error" })
        }
      },
    )
  },
  prepareNewRun: () => set({
    pendingRunConfigSnapshot: snapshotDocumentDesensitizationConfig(get().globalConfig),
    pendingHistoryReplacement: null,
  }),
  prepareHistoryReplacement: () => {
    const state = get()
    if (!state.activeHistoryRecordId || !state.result) {
      return false
    }
    set({
      pendingRunConfigSnapshot: snapshotDocumentDesensitizationConfig(state.globalConfig),
      pendingHistoryReplacement: {
        recordId: state.activeHistoryRecordId,
        ...(state.result.outputPath ? { outputPath: state.result.outputPath } : {}),
      },
    })
    return true
  },
  setPhase: (phase) => set({ phase }),
  setProgressMessage: (progressMessage) => set({ progressMessage }),
  setSourceText: (sourceText) => set({ sourceText }),
  setResult: (result, desensitizedAt, historyRecordId) => {
    const startedAt = get().startedAt
    const durationMs = result.durationMs ?? (startedAt ? Date.now() - startedAt : null)
    const resultConfigSnapshot = snapshotDocumentDesensitizationConfig(
      get().runConfigSnapshot ?? get().globalConfig,
    )
    set({
      result: durationMs === null ? result : { ...result, durationMs },
      resultConfigSnapshot,
      activeHistoryRecordId: historyRecordId,
      desensitizedAt,
      phase: "done",
      error: null,
      progressMessage: "文档脱敏已完成",
      abortController: null,
      pendingRunConfigSnapshot: null,
      pendingHistoryReplacement: null,
      durationMs,
    })
  },
  setError: (error) => {
    const startedAt = get().startedAt
    set({
      error,
      phase: "error",
      abortController: null,
      pendingRunConfigSnapshot: null,
      pendingHistoryReplacement: null,
      durationMs: startedAt ? Date.now() - startedAt : get().durationMs,
    })
  },
  restoreAfterReplacementFailure: () => set({
    phase: "done",
    error: null,
    progressMessage: "",
    abortController: null,
    runConfigSnapshot: null,
    pendingRunConfigSnapshot: null,
    pendingHistoryReplacement: null,
    startedAt: null,
  }),
  setAbortController: (abortController) => set({ abortController }),
  startRun: (filePath, abortController, startedAt, configSnapshot, replacementTarget) => {
    const state = get()
    const preserveResult = replacementTarget !== null
    set({
      ...createTransientState(),
      documentFilePath: filePath,
      phase: "reading",
      progressMessage: "正在读取文档正文...",
      abortController,
      startedAt,
      runConfigSnapshot: snapshotDocumentDesensitizationConfig(configSnapshot),
      ...(preserveResult
        ? {
            result: state.result,
            resultConfigSnapshot: state.resultConfigSnapshot,
            activeHistoryRecordId: state.activeHistoryRecordId,
            desensitizedAt: state.desensitizedAt,
            durationMs: state.durationMs,
          }
        : {}),
    })
  },
  loadFromHistory: (record) => {
    const resultConfigSnapshot = normalizeDocumentDesensitizationConfig(record.config)
    set({
      documentFilePath: record.sourceFilePath,
      phase: "done",
      runConfigSnapshot: null,
      resultConfigSnapshot,
      activeHistoryRecordId: record.id,
      pendingRunConfigSnapshot: null,
      pendingHistoryReplacement: null,
      result: {
        ...record.result,
        outputPath: record.result.outputPath ?? record.outputFilePath,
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
    })
  },
  cancel: () => {
    const state = get()
    const startedAt = state.startedAt
    state.abortController?.abort()
    const restoreHistoryResult = Boolean(state.activeHistoryRecordId && state.result)
    set({
      abortController: null,
      phase: restoreHistoryResult ? "done" : "configuring",
      progressMessage: restoreHistoryResult ? "" : "已停止文档脱敏",
      runConfigSnapshot: null,
      pendingRunConfigSnapshot: null,
      pendingHistoryReplacement: null,
      durationMs: restoreHistoryResult
        ? state.durationMs
        : startedAt ? Date.now() - startedAt : state.durationMs,
    })
  },
  resetForNewFile: (filePath) =>
    set({
      ...createTransientState(),
      documentFilePath: filePath,
      phase: "configuring",
    }),
  resetToConfig: () => {
    const documentFilePath = get().documentFilePath
    get().abortController?.abort()
    set({
      ...createTransientState(),
      documentFilePath,
      phase: "configuring",
    })
  },
  resetToHome: () => {
    get().abortController?.abort()
    set(createTransientState())
  },
  retryFromConfig: () => set({
    phase: "configuring",
    error: null,
    result: null,
    resultConfigSnapshot: null,
    activeHistoryRecordId: null,
  }),
}))

export function isDocumentDesensitizingPhase(phase: DocumentDesensitizationPhase): boolean {
  return phase === "reading" || phase === "redacting" || phase === "organizing" || phase === "saving"
}

registerAuthenticationRuntimeStopHandler((message) => {
  const state = useDocumentDesensitizationStore.getState()
  if (!state.abortController) return
  state.abortController.abort()
  useDocumentDesensitizationStore.setState({
    abortController: null,
    phase: "error",
    error: message,
    progressMessage: "已取消",
  })
})
