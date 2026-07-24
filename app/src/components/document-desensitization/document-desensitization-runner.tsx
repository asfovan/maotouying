import { useEffect, useRef } from "react"
import { createAppError, toAppError } from "@/lib/app-error"
import { runDocumentDesensitizationTask } from "@/lib/document-desensitization-task"
import { useAppStore } from "@/stores/app-store"
import {
  isDocumentDesensitizingPhase,
  useDocumentDesensitizationStore,
} from "@/stores/document-desensitization-store"
import { showErrorToast, showToast } from "@/stores/toast-store"

export function DocumentDesensitizationRunner() {
  const documentDesensitizationFile = useAppStore((state) => state.documentDesensitizationFile)
  const documentDesensitizationRunToken = useAppStore(
    (state) => state.documentDesensitizationRunToken,
  )
  const documentDesensitizationRunPending = useAppStore(
    (state) => state.documentDesensitizationRunPending,
  )
  const consumeDocumentDesensitizationRun = useAppStore(
    (state) => state.consumeDocumentDesensitizationRun,
  )
  const handledRunTokenRef = useRef(0)

  useEffect(() => {
    if (!documentDesensitizationRunPending || !documentDesensitizationFile) {
      return
    }
    if (handledRunTokenRef.current === documentDesensitizationRunToken) {
      return
    }

    handledRunTokenRef.current = documentDesensitizationRunToken
    consumeDocumentDesensitizationRun(documentDesensitizationRunToken)
    void startDesensitization(documentDesensitizationFile)
  }, [documentDesensitizationRunToken]) // eslint-disable-line react-hooks/exhaustive-deps

  async function startDesensitization(filePath: string) {
    const appState = useAppStore.getState()
    const currentCase = appState.currentCase
    const store = useDocumentDesensitizationStore.getState()

    if (!currentCase) {
      showToast("请先打开案件后再执行文档脱敏", "error")
      return
    }

    if (isDocumentDesensitizingPhase(store.phase)) {
      if (store.documentFilePath) {
        appState.setDocumentDesensitizationFile(store.documentFilePath)
      }
      appState.setActiveView("document-desensitization")
      showToast("当前已有文档脱敏任务正在执行，请先停止后再重试。", "error")
      return
    }

    const controller = new AbortController()
    const startedAt = Date.now()
    const config = store.config
    store.startRun(filePath, controller, startedAt)

    try {
      const taskResult = await runDocumentDesensitizationTask(
        {
          path: filePath,
          configOverride: {
            selectedFieldIds: config.selectedFieldIds,
            fieldOverrides: config.fieldOverrides,
            customFields: config.customFields,
          },
        },
        {
          casePath: currentCase.path,
          llmConfig: appState.llmConfig,
          abortSignal: controller.signal,
          onSourceText: (text) => useDocumentDesensitizationStore.getState().setSourceText(text),
          onProgress: (progress) => {
            const currentStore = useDocumentDesensitizationStore.getState()
            currentStore.setPhase(progress.phase)
            currentStore.setProgressMessage(progress.message)
          },
        },
      )

      if (controller.signal.aborted || taskResult.error?.code === "ABORTED") {
        useDocumentDesensitizationStore.getState().cancel()
        showToast("已停止文档脱敏", "success")
        return
      }

      if (taskResult.status === "failed") {
        throw new Error(taskResult.error?.message ?? "文档脱敏失败")
      }
      if (!taskResult.result) {
        throw createAppError("UNKNOWN", "文档脱敏结果缺失。", {
          hint: "请重试一次；若仍失败，请记录文件与模型组合。",
        })
      }

      useDocumentDesensitizationStore.getState().setResult(taskResult.result, new Date())
      if (taskResult.warnings?.length) {
        showToast(taskResult.warnings.join("\n"), "warning")
      }
      showToast(`文档脱敏草稿已生成：${taskResult.outputPath ?? "草稿目录"}`, "success")
    } catch (error) {
      if (controller.signal.aborted) {
        return
      }
      const appError = toAppError(error)
      const inlineMessage = appError.hint
        ? `${appError.title}：${appError.detail}（${appError.hint}）`
        : `${appError.title}：${appError.detail}`
      useDocumentDesensitizationStore.getState().setError(inlineMessage)
      showErrorToast(error, { operation: "文档脱敏" })
    }
  }

  return null
}
