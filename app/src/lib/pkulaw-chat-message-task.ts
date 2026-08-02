import { createAppError } from "@/lib/app-error"
import { validateChatLlmConfig } from "@/lib/llm-config"
import {
  expandPkulawVerificationSelection,
  resolvePkulawMarkdownSelection,
  verifyPkulawMarkdownProvisions,
  type PkulawMarkdownSelection,
} from "@/lib/pkulaw-document-actions"
import { useAppStore, type LlmConfig } from "@/stores/app-store"
import { useBackgroundTaskStore } from "@/stores/background-task-store"
import { useChatStore } from "@/stores/chat-store"
import { showErrorToast, showToast } from "@/stores/toast-store"

const pendingTasks = new Map<string, Promise<boolean | null>>()

export function getPkulawChatMessageTaskId(conversationId: string, messageId: string) {
  return `pkulaw-chat-message:${conversationId}:${messageId}`
}

function taskProgressRatio(status: string) {
  if (status.includes("对比") || status.includes("判定")) return 0.75
  if (status.includes("北大法宝") || status.includes("权威")) return 0.5
  if (status.includes("提取") || status.includes("识别")) return 0.25
  return 0.1
}

export function startPkulawChatMessageVerification(options: {
  conversationId: string
  messageId: string
  content: string
  config: LlmConfig
  selection?: PkulawMarkdownSelection | null
}): Promise<boolean | null> {
  const configError = validateChatLlmConfig(options.config)
  if (configError) {
    showToast(configError, "warning")
    return Promise.resolve(null)
  }

  let selection: ReturnType<typeof resolvePkulawMarkdownSelection> = null
  if (options.selection) {
    try {
      const resolved = resolvePkulawMarkdownSelection(options.content, options.selection)
      selection = resolved
        ? expandPkulawVerificationSelection(options.content, resolved)
        : null
    } catch (error) {
      showErrorToast(error, { operation: "定位聊天回复选区" })
      return Promise.resolve(null)
    }
  }
  const target = selection?.text ?? options.content

  const taskId = getPkulawChatMessageTaskId(options.conversationId, options.messageId)
  const existing = pendingTasks.get(taskId)
  if (existing) return existing

  const controller = new AbortController()
  const abort = () => controller.abort()
  const backgroundStore = useBackgroundTaskStore.getState()
  backgroundStore.removeTask(taskId)
  backgroundStore.addTask({
    id: taskId,
    taskType: "pkulaw-chat-message",
    label: selection ? "法条校验：聊天选区" : "法条校验：聊天回复",
    sourceFilePath: `chat-message://${options.conversationId}/${options.messageId}`,
    abort,
    open: () => {
      useChatStore.getState().setActiveConversation(options.conversationId)
      useAppStore.getState().setActiveView("assistant")
    },
  })
  backgroundStore.updateTask(taskId, {
    progress: selection ? "正在准备选中文字..." : "正在准备回复内容...",
    progressRatio: 0.05,
  })

  const promise = verifyPkulawMarkdownProvisions(
    target,
    options.config,
    controller.signal,
    (status) => backgroundStore.updateTask(taskId, {
      progress: status,
      progressRatio: taskProgressRatio(status),
    }),
  ).then((transformed) => {
    if (controller.signal.aborted) return null
    if (transformed === null) {
      const emptyMessage = selection
        ? "选中文字中未识别到可校验的法条引用"
        : "当前回复中未识别到可校验的法条引用"
      backgroundStore.updateTask(taskId, {
        status: "done",
        progress: emptyMessage,
        progressRatio: 1,
      })
      showToast(emptyMessage, "info")
      return false
    }

    const displayContent = selection
      ? `${options.content.slice(0, selection.start)}${transformed}${options.content.slice(selection.end)}`
      : transformed

    const replaced = useChatStore.getState().replaceAssistantMessageDisplayContent(
      options.messageId,
      options.content,
      displayContent,
    )
    if (!replaced) {
      throw createAppError(
        "FILE_CONFLICT",
        "当前回复已发生变化，法条校验结果未写入。",
        {
          title: "回复已发生变化",
          hint: "请在最新回复上重新点击法条校验。",
        },
      )
    }

    const changed = displayContent !== options.content
    backgroundStore.updateTask(taskId, {
      status: "done",
      progress: changed ? "法条校验已完成" : "法条校验结果已是最新",
      progressRatio: 1,
    })
    showToast(
      changed ? "法条校验已完成" : "法条校验结果已是最新",
      "success",
    )
    return changed
  }).catch((error) => {
    if (controller.signal.aborted) {
      backgroundStore.updateTask(taskId, {
        status: "cancelled",
        progress: "已取消",
        error: null,
      })
      showToast("已取消法条校验", "info")
      return null
    }
    const appError = showErrorToast(error, { operation: "法条校验" })
    backgroundStore.updateTask(taskId, {
      status: "error",
      progress: "法条校验失败",
      error: appError
        ? `${appError.title}：${appError.detail}`
        : error instanceof Error ? error.message : String(error),
    })
    return null
  }).finally(() => {
    pendingTasks.delete(taskId)
    globalThis.setTimeout(() => {
      const task = useBackgroundTaskStore.getState().tasks.find((item) => item.id === taskId)
      if (task?.abort === abort) {
        useBackgroundTaskStore.getState().removeTask(taskId)
      }
    }, 5_000)
  })

  pendingTasks.set(taskId, promise)
  return promise
}
