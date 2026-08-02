import {
  runPkulawDocumentAction,
  type PkulawDocumentAction,
  type PkulawDocumentActionResult,
  type PkulawMarkdownSelection,
} from "@/lib/pkulaw-document-actions"
import { getFileName } from "@/lib/path-utils"
import { useAppStore, type LlmConfig } from "@/stores/app-store"
import { useBackgroundTaskStore, type BackgroundTask } from "@/stores/background-task-store"
import { useEditorSessionStore } from "@/stores/editor-session-store"
import { showErrorToast, showToast } from "@/stores/toast-store"

interface PendingPkulawDocumentTask {
  promise: Promise<PkulawDocumentActionResult | null>
}

const pendingTasks = new Map<string, PendingPkulawDocumentTask>()

function taskKey(casePath: string, filePath: string) {
  return `${casePath}\u0000${filePath}`
}

function taskProgressRatio(status: string) {
  if (status.includes("保存")) return 0.9
  if (status.includes("对比") || status.includes("校验")) return 0.7
  if (status.includes("北大法宝") || status.includes("权威")) return 0.5
  if (status.includes("提取") || status.includes("识别")) return 0.25
  return 0.1
}

function actionLabel(action: PkulawDocumentAction) {
  return action === "verify_provisions" ? "法条校验" : "生成法条链接"
}

export function getPkulawDocumentTaskAction(
  task: Pick<BackgroundTask, "id" | "taskType"> | null | undefined,
): PkulawDocumentAction | null {
  if (!task || task.taskType !== "pkulaw-document") return null
  if (task.id.startsWith("pkulaw-document:verify_provisions:")) return "verify_provisions"
  if (task.id.startsWith("pkulaw-document:get_linked_content:")) return "get_linked_content"
  return null
}

export function startPkulawDocumentTask(options: {
  action: PkulawDocumentAction
  casePath: string
  filePath: string
  config: LlmConfig
  content?: string
  selection?: PkulawMarkdownSelection | null
}) {
  const key = taskKey(options.casePath, options.filePath)
  const existing = pendingTasks.get(key)
  if (existing) return existing.promise

  const startedAt = Date.now()
  const taskId = `pkulaw-document:${options.action}:${startedAt}`
  const controller = new AbortController()
  const backgroundStore = useBackgroundTaskStore.getState()
  const label = actionLabel(options.action)
  const launchedFromEditor = options.content !== undefined

  backgroundStore.addTask({
    id: taskId,
    taskType: "pkulaw-document",
    label: `${label}：${getFileName(options.filePath)}`,
    sourceFilePath: options.filePath,
    startedAt,
    abort: () => controller.abort(),
    open: () => {
      const appState = useAppStore.getState()
      if (appState.currentCase?.path === options.casePath) {
        appState.openFileTab(options.filePath)
      }
    },
  })
  backgroundStore.updateTask(taskId, {
    progress: "正在准备 Markdown 内容...",
    progressRatio: 0.05,
  })

  const promise = runPkulawDocumentAction({
    ...options,
    signal: controller.signal,
    onStatus: (status) => {
      backgroundStore.updateTask(taskId, {
        progress: status,
        progressRatio: taskProgressRatio(status),
      })
    },
  }).then(async (result) => {
    if (controller.signal.aborted) return null
    if (!result.changed || !result.outputPath) {
      backgroundStore.updateTask(taskId, {
        status: "done",
        progress: result.usedSelection
          ? `所选内容中未识别到可${options.action === "verify_provisions" ? "校验" : "生成链接"}的法条引用`
          : `当前文档中未识别到可${options.action === "verify_provisions" ? "校验" : "生成链接"}的法条引用`,
        progressRatio: 1,
      })
      showToast(
        options.action === "verify_provisions"
          ? result.usedSelection
            ? "所选内容中未识别到可校验的法条引用，原文未修改"
            : "当前文档中未识别到可校验的法条引用，原文未修改"
          : result.usedSelection
            ? "所选内容中未识别到可生成链接的法规名称与条号，原文未修改"
            : "当前文档中未识别到可生成链接的法规名称与条号，原文未修改",
        "info",
      )
      return result
    }

    if (useAppStore.getState().currentCase?.path === options.casePath) {
      useEditorSessionStore.getState().publishFileRevision(
        options.casePath,
        result.outputPath,
        taskId,
      )
      if (!launchedFromEditor) {
        useAppStore.getState().openFileTab(result.outputPath)
      }
    }

    backgroundStore.updateTask(taskId, {
      status: "done",
      progress: result.usedSelection
        ? `已基于选区完成${label}`
        : `已完成${label}`,
      progressRatio: 1,
    })
    showToast(
      options.action === "verify_provisions"
        ? result.usedSelection
          ? "已基于选区完成法条校验，并更新原文"
          : "已完成法条校验，并更新原文"
        : result.usedSelection
          ? "已为选中内容生成法条链接，并更新原文"
          : "已生成法条链接，并更新原文",
      "success",
    )
    return result
  }).catch((error) => {
    if (controller.signal.aborted) {
      backgroundStore.updateTask(taskId, {
        status: "cancelled",
        progress: "已取消",
        error: null,
      })
      showToast(`已取消${label}`, "info")
      return null
    }
    const appError = showErrorToast(error, { operation: label })
    backgroundStore.updateTask(taskId, {
      status: "error",
      progress: `${label}失败`,
      error: appError
        ? `${appError.title}：${appError.detail}`
        : error instanceof Error ? error.message : String(error),
    })
    return null
  }).finally(() => {
    pendingTasks.delete(key)
    globalThis.setTimeout(() => backgroundStore.removeTask(taskId), 5000)
  })

  pendingTasks.set(key, { promise })
  return promise
}
