import { create } from "zustand"
import { createAppError, toAppError } from "@/lib/app-error"
import type { TimelineGenerationProgress } from "@/lib/timeline-generator"
import { runTimelineExtractionTask } from "@/lib/timeline-task"
import type { LlmConfig } from "@/stores/app-store"
import { showErrorToast, showToast } from "@/stores/toast-store"

interface TimelineGenerationStore {
  casePath: string | null
  progress: TimelineGenerationProgress | null
  setProgress: (progress: TimelineGenerationProgress | null) => void
  targetDirectory: string
  setTargetDirectory: (dir: string) => void
  pendingGenerationTarget: string | null
  setPendingGenerationTarget: (path: string | null) => void
  abortController: AbortController | null
  abortReason: "user" | "system" | null
  initializeForCase: (casePath: string | null) => void
  startGeneration: (params: {
    casePath: string
    targetDirectory: string
    targetFile?: string
    config: LlmConfig
  }) => Promise<boolean>
  cancelGeneration: () => void
  clearProgress: () => void
}

export const useTimelineGenerationStore = create<TimelineGenerationStore>((set) => ({
  casePath: null,
  progress: null,
  setProgress: (progress) => set({ progress }),
  targetDirectory: "",
  setTargetDirectory: (targetDirectory) => set({ targetDirectory }),
  pendingGenerationTarget: null,
  setPendingGenerationTarget: (pendingGenerationTarget) => set({ pendingGenerationTarget }),
  abortController: null,
  abortReason: null,
  initializeForCase: (casePath) =>
    set((state) => {
      if (!casePath) {
        state.abortController?.abort()
        return {
          casePath: null,
          progress: null,
          targetDirectory: "",
          pendingGenerationTarget: null,
          abortController: null,
          abortReason: null,
        }
      }

      if (state.casePath === casePath) {
        return state.targetDirectory
          ? { casePath }
          : {
              casePath,
              targetDirectory: casePath,
            }
      }

      state.abortController?.abort()

      return {
        casePath,
        progress: null,
        targetDirectory: casePath,
        pendingGenerationTarget: null,
        abortController: null,
        abortReason: null,
      }
    }),
  startGeneration: async ({ casePath, targetDirectory, targetFile, config }) => {
    const existingController = useTimelineGenerationStore.getState().abortController
    if (existingController) {
      return false
    }

    const controller = new AbortController()

    set({
      casePath,
      targetDirectory,
      abortController: controller,
      abortReason: null,
      progress: null,
    })

    const handleAbort = () => {
      const state = useTimelineGenerationStore.getState()
      if (state.abortController === controller) {
        set({
          abortController: null,
          abortReason: null,
          progress: null,
        })
      }

      if (state.abortReason === "user") {
        showToast("已取消时间线生成。", "info")
      }
    }

    try {
      const result = await runTimelineExtractionTask({
        scope: targetFile
          ? "file"
          : targetDirectory === casePath
            ? "case"
            : "directory",
        path: targetFile ?? (targetDirectory === casePath ? undefined : targetDirectory),
      }, {
        casePath,
        llmConfig: config,
        abortSignal: controller.signal,
        onProgress: (progress) => {
          if (useTimelineGenerationStore.getState().abortController !== controller) {
            return
          }

          set({
            casePath,
            targetDirectory,
            progress,
          })
        },
      })

      if (controller.signal.aborted || result.error?.code === "ABORTED") {
        handleAbort()
        return false
      }

      if (result.status === "failed") {
        throw createAppError("UPSTREAM_FAILURE", result.error?.message ?? "时间线生成失败。")
      }

      const finalProgress = useTimelineGenerationStore.getState().progress
      showToast(
        `时间线已更新：从 ${finalProgress?.totalFiles ?? 0} 个文件提取 ${finalProgress?.extractedEvents ?? 0} 条事件。`,
        "success",
      )
      return true
    } catch (error) {
      if (controller.signal.aborted) {
        handleAbort()
        return false
      }

      const appError = toAppError(error)
      const inlineMessage = appError.hint
        ? `${appError.detail}（${appError.hint}）`
        : appError.detail
      if (useTimelineGenerationStore.getState().abortController === controller) {
        set({
          abortController: null,
          abortReason: null,
          progress: {
            totalFiles: 0,
            processedFiles: 0,
            currentFile: "",
            extractedEvents: 0,
            status: "error",
            error: inlineMessage,
          },
        })
      }
      showErrorToast(error, { operation: "生成时间线" })
      return false
    } finally {
      if (useTimelineGenerationStore.getState().abortController === controller) {
        set({
          abortController: null,
          abortReason: null,
        })
      }
    }
  },
  cancelGeneration: () => {
    const controller = useTimelineGenerationStore.getState().abortController
    if (!controller) {
      return
    }

    set({ abortReason: "user" })
    controller.abort()
  },
  clearProgress: () =>
    set((state) => (
      state.abortController
        ? state
        : { progress: null }
    )),
}))
