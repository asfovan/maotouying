import { create } from "zustand"
import { getOcrAvailability } from "@/hooks/use-llm-config-for-ocr"
import {
  beginSharedOcrBatch,
  clearGlobalOcrCacheForDirectory,
  clearInvalidGlobalOcrCacheForDirectory,
  finishSharedOcrBatch,
  getOcrDirectoryStats,
  isOcrConflictErrorMessage,
  runOcrCache,
  type OcrRunProgress,
} from "@/lib/ocr-cache"
import { relativePath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import type { OcrProcessingMode } from "@/stores/evidence-book-store"

export type OcrCachePhase = "idle" | "scanning" | "processing" | "done" | "error"

interface OcrCacheState {
  casePath: string
  phase: OcrCachePhase
  targetDir: string
  progress: OcrRunProgress | null
  abortController: AbortController | null
  lastMode: OcrProcessingMode
  error: string | null
  totalFiles: number
  incrementalFiles: number
  staleCacheFiles: number
}

interface OcrCacheActions {
  initializeForCase: (casePath: string) => void
  setTargetDir: (dir: string) => void
  scanDir: (casePath: string, targetDir: string) => Promise<void>
  clearCacheForDir: (casePath: string) => Promise<{ deletedCount: number }>
  clearInvalidCacheForDir: (casePath: string) => Promise<{ deletedCount: number }>
  startOcr: (casePath: string, mode: OcrProcessingMode) => Promise<void>
  cancelOcr: () => void
  reset: () => void
}

const DEFAULT_STATE: OcrCacheState = {
  casePath: "",
  phase: "idle",
  targetDir: "",
  progress: null,
  abortController: null,
  lastMode: "full",
  error: null,
  totalFiles: 0,
  incrementalFiles: 0,
  staleCacheFiles: 0,
}

let scanRequestToken = 0

export const useOcrCacheStore = create<OcrCacheState & OcrCacheActions>((set, get) => ({
  ...DEFAULT_STATE,

  initializeForCase: (casePath) => {
    const state = get()

    if (state.casePath && state.casePath !== casePath) {
      state.abortController?.abort()
      set({
        ...DEFAULT_STATE,
        casePath,
        targetDir: casePath,
      })
      return
    }

    if (state.casePath !== casePath || !state.targetDir) {
      set({
        casePath,
        targetDir: casePath,
      })
    }
  },

  setTargetDir: (targetDir) => set({ targetDir }),

  scanDir: async (casePath, targetDir) => {
    const currentState = get()
    if (currentState.phase === "processing" && currentState.casePath === casePath) {
      return
    }

    const requestToken = ++scanRequestToken

    set({
      casePath,
      phase: "scanning",
      targetDir,
      progress: null,
      abortController: null,
      error: null,
    })

    try {
      const stats = await getOcrDirectoryStats(
        targetDir,
        casePath,
        getOcrAvailability().config,
      )

      if (requestToken !== scanRequestToken) {
        return
      }

      set({
        casePath,
        phase: "idle",
        targetDir,
        totalFiles: stats.totalFiles,
        incrementalFiles: stats.incrementalFiles,
        staleCacheFiles: stats.staleCacheFiles,
        error: null,
      })
    } catch (error) {
      if (requestToken !== scanRequestToken) {
        return
      }

      set({
        casePath,
        phase: "error",
        targetDir,
        progress: null,
        abortController: null,
        totalFiles: 0,
        incrementalFiles: 0,
        staleCacheFiles: 0,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  },

  clearCacheForDir: async (casePath) => {
    const { targetDir } = get()
    const result = await clearGlobalOcrCacheForDirectory(casePath, targetDir)
    await get().scanDir(casePath, targetDir)
    return result
  },

  clearInvalidCacheForDir: async (casePath) => {
    const { targetDir } = get()
    const result = await clearInvalidGlobalOcrCacheForDirectory(casePath, targetDir)
    await get().scanDir(casePath, targetDir)
    return result
  },

  startOcr: async (casePath, mode) => {
    const { targetDir } = get()
    if (!targetDir) {
      set({
        phase: "error",
        error: "请先选择要执行 OCR 预处理的目录。",
      })
      return
    }

    const ocrAvailability = getOcrAvailability()
    if (!ocrAvailability.config) {
      set({
        phase: "error",
        error: ocrAvailability.message ?? "请先在设置中完成 OCR 配置。",
      })
      return
    }

    let batch = null
    const controller = new AbortController()

    try {
      batch = beginSharedOcrBatch(
        casePath,
        "ocr-cache",
        relativePath(casePath, targetDir) ? `${relativePath(casePath, targetDir)}/` : "案件根目录",
      )

      set({
        casePath,
        phase: "processing",
        progress: {
          done: 0,
          total: 0,
          currentFile: "",
          failures: [],
        },
        abortController: controller,
        lastMode: mode,
        error: null,
      })

      const result = await runOcrCache(casePath, targetDir, ocrAvailability.config, {
        mode,
        signal: controller.signal,
        batch,
        onProgress: (progress) => {
          set({ progress })
        },
      })
      const stats = await getOcrDirectoryStats(
        targetDir,
        casePath,
        ocrAvailability.config,
      )

      if (result.succeededCount > 0) {
        useAppStore.getState().bumpDataVersion()
      }

      set({
        phase: "done",
        abortController: null,
        totalFiles: stats.totalFiles,
        incrementalFiles: stats.incrementalFiles,
        staleCacheFiles: stats.staleCacheFiles,
      })
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
        set({
          phase: "idle",
          progress: null,
          abortController: null,
          staleCacheFiles: get().staleCacheFiles,
          error: null,
        })
        return
      }

      if (isOcrConflictErrorMessage(error instanceof Error ? error.message : String(error))) {
        throw error
      }

      set({
        phase: "error",
        abortController: null,
        error: error instanceof Error ? error.message : String(error),
      })
    } finally {
      finishSharedOcrBatch(batch)
    }
  },

  cancelOcr: () => {
    get().abortController?.abort()
  },

  reset: () => {
    set(DEFAULT_STATE)
  },
}))
