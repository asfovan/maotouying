import { create } from "zustand"
import { registerAuthenticationRuntimeStopHandler } from "@/lib/auth-runtime"

export type BackgroundTaskStatus = "running" | "done" | "error" | "cancelled"

export interface BackgroundTask {
  id: string
  taskType:
    | "ocr"
    | "index"
    | "document-desensitization"
    | "contract-review"
    | "timeline"
    | "batch-analysis"
    | "pkulaw-document"
    | "pkulaw-chat-message"
  label: string
  sourceFilePath: string
  status: BackgroundTaskStatus
  progress: string | null
  progressRatio: number
  error: string | null
  startedAt: number
  abort: () => void
  open?: () => void
}

interface BackgroundTaskStore {
  tasks: BackgroundTask[]
  addTask: (
    task: Pick<BackgroundTask, "id" | "taskType" | "label" | "sourceFilePath" | "abort">
      & Partial<Pick<BackgroundTask, "startedAt" | "open">>,
  ) => void
  updateTask: (
    id: string,
    patch: Partial<Pick<BackgroundTask, "status" | "progress" | "progressRatio" | "error">>,
  ) => void
  removeTask: (id: string) => void
  getTaskForFile: (filePath: string) => BackgroundTask | undefined
}

export const useBackgroundTaskStore = create<BackgroundTaskStore>((set, get) => ({
  tasks: [],
  addTask: (task) =>
    set((state) => ({
      tasks: [
        ...state.tasks,
        {
          ...task,
          status: "running",
          progress: null,
          progressRatio: 0,
          error: null,
          startedAt: task.startedAt ?? Date.now(),
        },
      ],
    })),
  updateTask: (id, patch) =>
    set((state) => ({
      tasks: state.tasks.map((task) => {
        if (task.id !== id) return task
        if (task.status === "cancelled" && patch.status !== "running") {
          return task
        }
        return { ...task, ...patch }
      }),
    })),
  removeTask: (id) =>
    set((state) => ({
      tasks: state.tasks.filter((task) => task.id !== id),
    })),
  getTaskForFile: (filePath) => {
    const tasks = get().tasks

    for (let index = tasks.length - 1; index >= 0; index -= 1) {
      const task = tasks[index]
      if (task?.sourceFilePath === filePath) {
        return task
      }
    }

    return undefined
  },
}))

registerAuthenticationRuntimeStopHandler((message) => {
  const store = useBackgroundTaskStore.getState()
  for (const task of store.tasks) {
    if (task.status !== "running") continue
    task.abort()
    store.updateTask(task.id, {
      status: "cancelled",
      progress: "已取消",
      error: message,
    })
  }
})
