import { useBackgroundTaskStore } from "@/stores/background-task-store"

export function getPkulawTaskProgressRatio(status: string): number {
  if (status.includes("保存")) return 0.9
  if (status.includes("对比") || status.includes("校验") || status.includes("判定")) return 0.75
  if (status.includes("北大法宝") || status.includes("权威")) return 0.5
  if (status.includes("提取") || status.includes("识别")) return 0.25
  return 0.1
}

export function createPendingTaskRegistry<T>() {
  const tasks = new Map<string, Promise<T>>()
  return {
    get: (key: string) => tasks.get(key),
    set: (key: string, promise: Promise<T>) => tasks.set(key, promise),
    delete: (key: string) => tasks.delete(key),
  }
}

export function schedulePkulawTaskRemoval(
  taskId: string,
  options: { expectedAbort?: () => void; delayMs?: number } = {},
) {
  globalThis.setTimeout(() => {
    const store = useBackgroundTaskStore.getState()
    const task = store.tasks.find((item) => item.id === taskId)
    if (!task || (options.expectedAbort && task.abort !== options.expectedAbort)) return
    store.removeTask(taskId)
  }, options.delayMs ?? 5_000)
}
