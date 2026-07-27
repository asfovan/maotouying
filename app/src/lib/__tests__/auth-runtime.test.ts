import { beforeEach, describe, expect, it, vi } from "vitest"
import { stopAuthenticationRuntime } from "@/lib/auth-runtime"
import { useBackgroundTaskStore } from "@/stores/background-task-store"

describe("authenticated runtime stop", () => {
  beforeEach(() => {
    useBackgroundTaskStore.setState({ tasks: [] })
  })

  it("aborts running background tasks and marks them cancelled", () => {
    const abort = vi.fn()
    useBackgroundTaskStore.getState().addTask({
      id: "task-1",
      taskType: "timeline",
      label: "生成时间线",
      sourceFilePath: "/case",
      abort,
    })

    stopAuthenticationRuntime()

    expect(abort).toHaveBeenCalledTimes(1)
    expect(useBackgroundTaskStore.getState().tasks[0]).toMatchObject({
      status: "cancelled",
      progress: "已取消",
      error: "登录状态已变化，请重新登录后重试",
    })
  })
})
