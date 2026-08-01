import { create } from "zustand"
import { registerAuthenticationRuntimeStopHandler } from "@/lib/auth-runtime"
import { createAppError, toAppError } from "@/lib/app-error"
import { normalizeLlmAccessError } from "@/lib/llm-access"
import type {
  TimelineGenerationMode,
  TimelineGenerationProgress,
} from "@/lib/timeline-generator"
import {
  runTimelineExtractionTask,
  type TimelineExtractionTaskResult,
} from "@/lib/timeline-task"
import type { LlmConfig } from "@/stores/app-store"
import { showErrorToast, showToast } from "@/stores/toast-store"

interface TimelineGenerationStore {
  casePath: string | null
  progress: TimelineGenerationProgress | null
  setProgress: (progress: TimelineGenerationProgress | null) => void
  pendingGenerationTarget: string | null
  setPendingGenerationTarget: (path: string | null) => void
  abortController: AbortController | null
  initializeForCase: (casePath: string | null) => void
  startGeneration: (params: {
    casePath: string
    mode: TimelineGenerationMode
    targetFile?: string
    config: LlmConfig
  }) => Promise<boolean>
  cancelGeneration: () => void
  clearProgress: () => void
}

function createTimelineGenerationError(error: TimelineExtractionTaskResult["error"]) {
  const message = error?.message ?? "时间线生成失败。"
  if (error?.code === "MEMBERSHIP_REQUIRED") {
    const prefixedMessage = message.includes("MEMBERSHIP_REQUIRED")
      ? message
      : `MEMBERSHIP_REQUIRED: ${message}`
    return normalizeLlmAccessError(new Error(prefixedMessage))
      ?? createAppError("MEMBERSHIP_REQUIRED", message)
  }

  return createAppError("UPSTREAM_FAILURE", message)
}

export const useTimelineGenerationStore = create<TimelineGenerationStore>((set, get) => ({
  casePath: null,
  progress: null,
  setProgress: (progress) => set({ progress }),
  pendingGenerationTarget: null,
  setPendingGenerationTarget: (pendingGenerationTarget) => set({ pendingGenerationTarget }),
  abortController: null,
  initializeForCase: (casePath) =>
    set((state) => {
      if (!casePath) {
        state.abortController?.abort()
        return {
          casePath: null,
          progress: null,
          pendingGenerationTarget: null,
          abortController: null,
        }
      }

      if (state.casePath === casePath) {
        return { casePath }
      }

      state.abortController?.abort()

      return {
        casePath,
        progress: null,
        pendingGenerationTarget: null,
        abortController: null,
      }
    }),
  startGeneration: async ({ casePath, mode, targetFile, config }) => {
    const existingController = useTimelineGenerationStore.getState().abortController
    if (existingController) {
      return false
    }

    const controller = new AbortController()

    set({
      casePath,
      abortController: controller,
      progress: null,
    })

    const handleAbort = () => {
      const state = useTimelineGenerationStore.getState()
      if (state.abortController === controller) {
        set({
          abortController: null,
          progress: null,
        })
      }
    }

    try {
      const result = await runTimelineExtractionTask({
        scope: targetFile ? "file" : "case",
        path: targetFile,
        ...(targetFile ? {} : { mode: mode === "generate" ? "generate" : "update" }),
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
            progress,
          })
        },
      })

      if (controller.signal.aborted || result.error?.code === "ABORTED") {
        handleAbort()
        return false
      }

      if (result.status === "failed") {
        throw createTimelineGenerationError(result.error)
      }

      const finalProgress = useTimelineGenerationStore.getState().progress
      if ((finalProgress?.totalFiles ?? 0) === 0 && mode === "update") {
        showToast("时间线已是最新状态。", "info")
      } else if ((result.failedFiles?.length ?? 0) > 0) {
        showToast(
          `时间线已更新，${result.failedFiles?.length ?? 0} 个文件未成功提取。`,
          "warning",
        )
      } else {
        showToast(
          `时间线已更新：从 ${finalProgress?.totalFiles ?? 0} 个文件提取 ${finalProgress?.extractedEvents ?? 0} 条事件。`,
          "success",
        )
      }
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
          progress: {
            totalFiles: 0,
            processedFiles: 0,
            currentFile: "",
            extractedEvents: 0,
            status: "error",
            errorTitle: appError.title,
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
        })
      }
    }
  },
  cancelGeneration: () => {
    const controller = get().abortController
    if (!controller) {
      return
    }

    controller.abort()
    set({ abortController: null, progress: null })
    showToast("已取消时间线生成。", "info")
  },
  clearProgress: () =>
    set((state) => (
      state.abortController
        ? state
        : { progress: null }
    )),
}))

registerAuthenticationRuntimeStopHandler((message) => {
  const state = useTimelineGenerationStore.getState()
  if (!state.abortController) return
  state.abortController.abort()
  useTimelineGenerationStore.setState({
    abortController: null,
    progress: {
      totalFiles: 0,
      processedFiles: 0,
      currentFile: "",
      extractedEvents: 0,
      status: "error",
      error: message,
    },
  })
})
