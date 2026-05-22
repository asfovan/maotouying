import { useCallback } from "react"
import { ftsIndexCase, type FtsIndexStats } from "@/commands/fts"
import { useBackgroundTaskStore } from "@/stores/background-task-store"
import { showErrorToast } from "@/stores/toast-store"
import { toAppError } from "@/lib/app-error"

const pendingIndexRuns = new Map<string, Promise<FtsIndexStats>>()

export function useIndexCase() {
  const addTask = useBackgroundTaskStore((state) => state.addTask)
  const updateTask = useBackgroundTaskStore((state) => state.updateTask)
  const removeTask = useBackgroundTaskStore((state) => state.removeTask)

  const startIndexing = useCallback(
    (casePath: string) => {
      const normalizedCasePath = casePath.trim()
      if (!normalizedCasePath) {
        return Promise.reject(new Error("案件路径为空，无法建立全文索引"))
      }

      const existing = pendingIndexRuns.get(normalizedCasePath)
      if (existing) {
        return existing
      }

      const taskId = `index-${Date.now()}`
      addTask({
        id: taskId,
        taskType: "index",
        label: "建立案件全文索引",
        sourceFilePath: normalizedCasePath,
        abort: () => {},
      })
      updateTask(taskId, {
        progress: "正在扫描案件文件并建立全文索引...",
        progressRatio: 0.2,
      })

      const run = ftsIndexCase(normalizedCasePath)
        .then((stats) => {
          updateTask(taskId, {
            status: "done",
            progress: `已索引 ${stats.indexed_files} 个文件，跳过 ${stats.skipped_unchanged} 个未变更文件`,
            progressRatio: 1,
          })
          return stats
        })
        .catch((error) => {
          const appError = toAppError(error)
          const inlineMessage = appError.hint
            ? `${appError.title}：${appError.detail}（${appError.hint}）`
            : `${appError.title}：${appError.detail}`
          updateTask(taskId, {
            status: "error",
            error: inlineMessage,
            progress: `全文索引失败：${appError.detail}`,
          })
          showErrorToast(error, { operation: "全文索引" })
          throw error
        })
        .finally(() => {
          pendingIndexRuns.delete(normalizedCasePath)
          globalThis.setTimeout(() => removeTask(taskId), 5000)
        })

      pendingIndexRuns.set(normalizedCasePath, run)
      return run
    },
    [addTask, removeTask, updateTask],
  )

  return {
    startIndexing,
  }
}
