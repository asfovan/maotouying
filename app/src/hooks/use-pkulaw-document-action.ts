import { useCallback } from "react"
import { getLlmAccessDecision } from "@/lib/llm-access"
import { validateChatLlmConfig } from "@/lib/llm-config"
import {
  type PkulawDocumentAction,
  type PkulawMarkdownSelection,
} from "@/lib/pkulaw-document-actions"
import {
  getPkulawDocumentTaskAction,
  startPkulawDocumentTask,
} from "@/lib/pkulaw-document-task"
import { useAppStore } from "@/stores/app-store"
import { useBackgroundTaskStore } from "@/stores/background-task-store"
import { showToast } from "@/stores/toast-store"

export function usePkulawDocumentAction(filePath?: string) {
  const activeTask = useBackgroundTaskStore((state) => {
    if (!filePath) return undefined
    for (let index = state.tasks.length - 1; index >= 0; index -= 1) {
      const task = state.tasks[index]
      if (
        task?.taskType === "pkulaw-document"
        && task.sourceFilePath === filePath
        && task.status === "running"
      ) {
        return task
      }
    }
    return undefined
  })
  const runningAction = getPkulawDocumentTaskAction(activeTask)
  const status = activeTask?.progress ?? ""

  const cancel = useCallback(() => {
    activeTask?.abort()
  }, [activeTask])

  const run = useCallback(async (options: {
    action: PkulawDocumentAction
    filePath: string
    content?: string
    selection?: PkulawMarkdownSelection | null
  }) => {
    const appState = useAppStore.getState()
    const currentCase = appState.currentCase
    if (!currentCase) {
      showToast("请先打开案件后再使用北大法宝文档动作", "warning")
      return null
    }
    if (options.action === "verify_provisions") {
      const access = getLlmAccessDecision()
      if (!access.allowed) {
        showToast(`${access.message} ${access.hint}`, "warning")
        return null
      }
      const configError = validateChatLlmConfig(appState.llmConfig)
      if (configError) {
        showToast(configError, "warning")
        return null
      }
    }

    return startPkulawDocumentTask({
      ...options,
      casePath: currentCase.path,
      config: appState.llmConfig,
    })
  }, [])

  return { cancel, run, runningAction, status }
}
