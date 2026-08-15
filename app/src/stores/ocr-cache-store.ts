import { create } from "zustand"
import { isAbortError } from "@/lib/app-error"
import { registerAuthenticationRuntimeStopHandler } from "@/lib/auth-runtime"
import {
  getOcrAvailability,
  getOcrCacheExpectation,
  type OcrConfig,
} from "@/hooks/use-llm-config-for-ocr"
import {
  beginSharedOcrBatch,
  clearGlobalOcrCacheForDirectory,
  clearInvalidGlobalOcrCacheForDirectory,
  finishSharedOcrBatch,
  getGlobalOcrCacheClearSummaryForDirectory,
  getOcrDirectoryStats,
  isOcrConflictErrorMessage,
  runOcrCache,
  type OcrDirectoryStats,
  type OcrRunProgress,
} from "@/lib/ocr-cache"
import { normalizePath, relativePath, resolvePath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { useBackgroundTaskStore } from "@/stores/background-task-store"
import type { OcrProcessingMode } from "@/stores/evidence-book-store"
import {
  createProcessingRunLifecycle,
  createReleaseHandle,
  scheduleTaskRemoval,
} from "@/lib/batch-lifecycle"
import { createRequestId } from "@/lib/request-id"

export type OcrCachePhase = "idle" | "processing" | "cancelling" | "done" | "cancelled" | "error"
export type OcrStatsStatus = "idle" | "loading" | "refreshing" | "ready" | "error"

export interface OcrDirectoryStatsSnapshot extends OcrDirectoryStats {
  key: string
  casePath: string
  targetDir: string
  dataVersion: number
  configSignature: string
  scannedAt: number
  cacheEntryCount: number
  checkpointEntryCount: number
}

interface OcrCacheState {
  casePath: string
  phase: OcrCachePhase
  targetDir: string
  progress: OcrRunProgress | null
  abortController: AbortController | null
  lastMode: OcrProcessingMode
  executionError: string | null
  cacheEntryCount: number
  checkpointEntryCount: number
  statsStatus: OcrStatsStatus
  statsSnapshot: OcrDirectoryStatsSnapshot | null
  statsSnapshots: Record<string, OcrDirectoryStatsSnapshot>
  activeStatsKey: string | null
  scanError: string | null
  taskId: string | null
  startedAt: number | null
  runTargetDir: string | null
}

interface OcrCacheActions {
  initializeForCase: (casePath: string) => void
  setTargetDir: (dir: string) => void
  scanDir: (casePath: string, targetDir: string, options?: { force?: boolean }) => Promise<void>
  clearCacheForDir: (casePath: string) => Promise<{
    deletedCount: number
    textCacheDeletedCount: number
    checkpointDeletedCount: number
  }>
  clearInvalidCacheForDir: (casePath: string) => Promise<{ deletedCount: number }>
  startOcr: (casePath: string, mode: OcrProcessingMode) => Promise<void>
  cancelOcr: () => void
  reset: () => void
}

const DEFAULT_RUNTIME_STATE: Omit<OcrCacheState, "statsSnapshots"> = {
  casePath: "",
  phase: "idle",
  targetDir: "",
  progress: null,
  abortController: null,
  lastMode: "full",
  executionError: null,
  cacheEntryCount: 0,
  checkpointEntryCount: 0,
  statsStatus: "idle",
  statsSnapshot: null,
  activeStatsKey: null,
  scanError: null,
  taskId: null,
  startedAt: null,
  runTargetDir: null,
}

let scanRequestToken = 0
const processingLifecycle = createProcessingRunLifecycle()

function normalizeSnapshotPath(path: string) {
  const normalized = resolvePath(normalizePath(path)).replace(/\/+$/, "")
  return normalized.replace(/^([a-z]):\//, (_, drive: string) => `${drive.toUpperCase()}:/`)
}

export function getOcrStatsConfigSignature(ocrConfig: OcrConfig | undefined): string {
  const expectation = getOcrCacheExpectation(ocrConfig)
  return JSON.stringify({
    ocrBackends: expectation.ocrBackends
      ? [...new Set(expectation.ocrBackends.map((backend) => backend.trim()).filter(Boolean))].sort()
      : null,
    ocrModel: expectation.ocrModel?.trim() || null,
  })
}

export function buildOcrStatsSnapshotKey(
  casePath: string,
  targetDir: string,
  dataVersion: number,
  configSignature: string,
) {
  return [
    normalizeSnapshotPath(casePath),
    normalizeSnapshotPath(targetDir),
    String(dataVersion),
    configSignature,
  ].join("::")
}

function currentStatsIdentity(casePath: string, targetDir: string) {
  const appState = useAppStore.getState()
  const configSignature = getOcrStatsConfigSignature(getOcrAvailability().config)
  const dataVersion = appState.dataVersion
  return {
    dataVersion,
    configSignature,
    key: buildOcrStatsSnapshotKey(casePath, targetDir, dataVersion, configSignature),
  }
}

function scheduleBackgroundTaskRemoval(taskId: string, delayMs: number) {
  scheduleTaskRemoval(() => useBackgroundTaskStore.getState().removeTask(taskId), delayMs)
}

export const useOcrCacheStore = create<OcrCacheState & OcrCacheActions>((set, get) => ({
  ...DEFAULT_RUNTIME_STATE,
  statsSnapshots: {},

  initializeForCase: (casePath) => {
    const state = get()

    if (state.casePath && state.casePath !== casePath) {
      scanRequestToken += 1
      state.abortController?.abort()
      if (state.taskId) {
        useBackgroundTaskStore.getState().removeTask(state.taskId)
      }
      set({
        ...DEFAULT_RUNTIME_STATE,
        casePath,
        targetDir: casePath,
        statsSnapshots: {},
      })
      return
    }

    if (state.casePath !== casePath || !state.targetDir) {
      set({ casePath, targetDir: casePath })
    }
  },

  setTargetDir: (targetDir) => {
    const state = get()
    if (state.targetDir === targetDir) {
      return
    }

    const casePath = state.casePath
    const identity = casePath ? currentStatsIdentity(casePath, targetDir) : null
    const cached = identity ? state.statsSnapshots[identity.key] ?? null : null
    set({
      targetDir,
      phase: state.phase === "processing" || state.phase === "cancelling" ? state.phase : "idle",
      progress: state.phase === "processing" || state.phase === "cancelling" ? state.progress : null,
      executionError: null,
      cacheEntryCount: cached?.cacheEntryCount ?? 0,
      checkpointEntryCount: cached?.checkpointEntryCount ?? 0,
      statsSnapshot: cached,
      statsStatus: cached ? "ready" : "idle",
      scanError: null,
    })
  },

  scanDir: async (casePath, targetDir, options = {}) => {
    const currentState = get()
    if (
      (currentState.phase === "processing" || currentState.phase === "cancelling")
      && currentState.casePath === casePath
    ) {
      return
    }

    const identity = currentStatsIdentity(casePath, targetDir)
    const cached = currentState.statsSnapshots[identity.key]
    if (!options.force && cached) {
      set({
        casePath,
        targetDir,
        statsSnapshot: cached,
        statsStatus: "ready",
        activeStatsKey: null,
        scanError: null,
        cacheEntryCount: cached.cacheEntryCount,
        checkpointEntryCount: cached.checkpointEntryCount,
      })
      return
    }
    if (
      !options.force
      && currentState.activeStatsKey === identity.key
      && (currentState.statsStatus === "loading" || currentState.statsStatus === "refreshing")
    ) {
      return
    }

    const requestToken = ++scanRequestToken
    const retainedSnapshot = currentState.statsSnapshot?.casePath === casePath
      && currentState.statsSnapshot.targetDir === targetDir
      ? currentState.statsSnapshot
      : null

    set({
      casePath,
      targetDir,
      statsSnapshot: retainedSnapshot,
      statsStatus: retainedSnapshot ? "refreshing" : "loading",
      activeStatsKey: identity.key,
      scanError: null,
    })

    try {
      const [stats, clearSummary] = await Promise.all([
        getOcrDirectoryStats(
          targetDir,
          casePath,
          getOcrAvailability().config,
        ),
        getGlobalOcrCacheClearSummaryForDirectory(casePath, targetDir),
      ])

      const latestState = get()
      if (
        requestToken !== scanRequestToken
        || latestState.casePath !== casePath
        || latestState.targetDir !== targetDir
      ) {
        return
      }

      const snapshot: OcrDirectoryStatsSnapshot = {
        ...stats,
        ...identity,
        casePath,
        targetDir,
        scannedAt: Date.now(),
        cacheEntryCount: clearSummary.textCacheCount,
        checkpointEntryCount: clearSummary.checkpointCount,
      }
      set((state) => ({
        statsSnapshot: snapshot,
        statsSnapshots: { ...state.statsSnapshots, [identity.key]: snapshot },
        statsStatus: "ready",
        activeStatsKey: null,
        scanError: null,
        cacheEntryCount: clearSummary.textCacheCount,
        checkpointEntryCount: clearSummary.checkpointCount,
      }))
    } catch (error) {
      const latestState = get()
      if (
        requestToken !== scanRequestToken
        || latestState.casePath !== casePath
        || latestState.targetDir !== targetDir
      ) {
        return
      }

      set({
        statsStatus: "error",
        activeStatsKey: null,
        scanError: error instanceof Error ? error.message : String(error),
      })
    }
  },

  clearCacheForDir: async (casePath) => {
    const { targetDir } = get()
    const result = await clearGlobalOcrCacheForDirectory(casePath, targetDir)
    if (result.deletedCount > 0) {
      useAppStore.getState().bumpDataVersion()
    }
    await get().scanDir(casePath, targetDir, { force: true })
    return result
  },

  clearInvalidCacheForDir: async (casePath) => {
    const { targetDir } = get()
    const result = await clearInvalidGlobalOcrCacheForDirectory(casePath, targetDir)
    if (result.deletedCount > 0) {
      useAppStore.getState().bumpDataVersion()
    }
    await get().scanDir(casePath, targetDir, { force: true })
    return result
  },

  startOcr: async (casePath, mode) => {
    const currentState = get()
    if (
      currentState.phase === "processing"
      || currentState.phase === "cancelling"
      || currentState.taskId !== null
      || processingLifecycle.isActive()
    ) {
      return
    }
    // 若上一次任务成功收尾时恰好收到认证停止通知，abort 分支不会消费它；在此消费，避免闩死后续启动。
    processingLifecycle.clearStopNotice()
    const { targetDir } = currentState
    if (!targetDir) {
      set({ phase: "error", executionError: "请先选择要执行 OCR 预处理的目录。" })
      return
    }

    const ocrAvailability = getOcrAvailability()
    if (!ocrAvailability.config) {
      set({
        phase: "error",
        executionError: ocrAvailability.message ?? "请先在设置中完成 OCR 配置。",
      })
      return
    }

    const controller = new AbortController()
    const startedAt = Date.now()
    const taskId = createRequestId("ocr-cache")
    const scopeLabel = relativePath(casePath, targetDir)
      ? `${relativePath(casePath, targetDir)}/`
      : "案件根目录"
    const batchHandle = createReleaseHandle(finishSharedOcrBatch)
    let taskRegistered = false

    processingLifecycle.start()
    try {
      const batch = batchHandle.set(beginSharedOcrBatch(casePath, "ocr-cache", scopeLabel))

      set({
        casePath,
        phase: "processing",
        progress: { done: 0, total: 0, currentFile: "", failures: [] },
        abortController: controller,
        lastMode: mode,
        executionError: null,
        taskId,
        startedAt,
        runTargetDir: targetDir,
      })

      useBackgroundTaskStore.getState().addTask({
        id: taskId,
        taskType: "ocr",
        label: `OCR 文档预处理：${scopeLabel}`,
        sourceFilePath: targetDir,
        startedAt,
        abort: () => useOcrCacheStore.getState().cancelOcr(),
        open: () => useAppStore.getState().setActiveView("ocr-cache"),
      })
      taskRegistered = true

      const result = await runOcrCache(casePath, targetDir, ocrAvailability.config, {
        mode,
        signal: controller.signal,
        batch,
        onProgress: (progress) => {
          const latestState = get()
          if (latestState.taskId !== taskId || latestState.phase !== "processing") {
            return
          }
          set({ progress })
          useBackgroundTaskStore.getState().updateTask(taskId, {
            progress: progress.detail ?? (progress.currentFile
              ? `已处理 ${progress.done}/${progress.total}：${progress.currentFile}`
              : `正在准备 ${progress.total} 个文件`),
            progressRatio: progress.total > 0 ? progress.done / progress.total : 0,
          })
        },
      })

      if (get().taskId !== taskId) {
        return
      }
      if (result.succeededCount > 0) {
        useAppStore.getState().bumpDataVersion()
      }

      batchHandle.release()
      set({
        phase: "done",
        abortController: null,
        taskId: null,
        executionError: null,
      })
      useBackgroundTaskStore.getState().updateTask(taskId, {
        status: "done",
        progress: result.failures.length > 0
          ? `OCR 已完成，${result.failures.length} 个文件失败`
          : "OCR 已全部完成",
        progressRatio: 1,
      })
      scheduleBackgroundTaskRemoval(taskId, 5_000)
      await get().scanDir(casePath, targetDir, { force: true })
    } catch (error) {
      if (get().taskId !== taskId && taskRegistered) {
        return
      }

      if (isAbortError(error, controller.signal)) {
        const stopNotice = processingLifecycle.consumeStopNotice()
        batchHandle.release()
        set({
          phase: "cancelled",
          abortController: null,
          taskId: null,
          executionError: stopNotice,
        })
        if (taskRegistered) {
          useBackgroundTaskStore.getState().updateTask(taskId, {
            status: "done",
            progress: stopNotice ?? "OCR 任务已取消",
          })
          scheduleBackgroundTaskRemoval(taskId, 1_000)
        }
        globalThis.setTimeout(() => {
          const state = get()
          if (state.phase === "cancelled" && state.casePath === casePath) {
            set({ phase: "idle", progress: null, startedAt: null, runTargetDir: null })
          }
        }, 2_500)
        return
      }

      const message = error instanceof Error ? error.message : String(error)
      batchHandle.release()
      set({
        phase: "error",
        abortController: null,
        taskId: null,
        executionError: message,
      })
      if (taskRegistered) {
        useBackgroundTaskStore.getState().updateTask(taskId, {
          status: "error",
          error: message,
          progress: `OCR 处理失败：${message}`,
        })
        scheduleBackgroundTaskRemoval(taskId, 5_000)
      }
      if (isOcrConflictErrorMessage(message)) {
        throw error
      }
    } finally {
      batchHandle.release()
      processingLifecycle.finish()
    }
  },

  cancelOcr: () => {
    const state = get()
    if (state.phase !== "processing" || !state.abortController) {
      return
    }

    state.abortController.abort()
    set({ phase: "cancelling" })
    if (state.taskId) {
      useBackgroundTaskStore.getState().updateTask(state.taskId, {
        progress: "正在停止 OCR 任务…",
      })
    }
  },

  reset: () => {
    processingLifecycle.clearStopNotice()
    const state = get()
    scanRequestToken += 1
    state.abortController?.abort()
    if (state.taskId) {
      useBackgroundTaskStore.getState().removeTask(state.taskId)
    }
    set({ ...DEFAULT_RUNTIME_STATE, statsSnapshots: {} })
  },
}))

useAppStore.subscribe((state, previousState) => {
  const nextCasePath = state.currentCase?.path ?? ""
  const previousCasePath = previousState.currentCase?.path ?? ""
  if (nextCasePath === previousCasePath) {
    return
  }
  if (nextCasePath) {
    useOcrCacheStore.getState().initializeForCase(nextCasePath)
  } else {
    useOcrCacheStore.getState().reset()
  }
})

registerAuthenticationRuntimeStopHandler((message) => {
  const state = useOcrCacheStore.getState()
  if (!state.abortController) return
  processingLifecycle.setStopNotice(message)
  state.abortController.abort()
  useOcrCacheStore.setState({
    abortController: null,
    phase: "cancelled",
    executionError: message,
  })
})
