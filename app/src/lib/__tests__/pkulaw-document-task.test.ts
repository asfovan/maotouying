import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  runPkulawDocumentAction: vi.fn(),
  openFileTab: vi.fn(),
  publishFileRevision: vi.fn(),
  showToast: vi.fn(),
  showErrorToast: vi.fn(),
}))

vi.mock("@/lib/pkulaw-document-actions", () => ({
  runPkulawDocumentAction: mocks.runPkulawDocumentAction,
}))
vi.mock("@/stores/app-store", () => ({
  useAppStore: {
    getState: () => ({
      currentCase: { path: "/case" },
      openFileTab: mocks.openFileTab,
    }),
  },
}))
vi.mock("@/stores/editor-session-store", () => ({
  useEditorSessionStore: {
    getState: () => ({ publishFileRevision: mocks.publishFileRevision }),
  },
}))
vi.mock("@/stores/toast-store", () => ({
  showToast: mocks.showToast,
  showErrorToast: mocks.showErrorToast,
}))

import {
  getPkulawDocumentTaskAction,
  startPkulawDocumentTask,
} from "@/lib/pkulaw-document-task"
import type { PkulawDocumentActionResult } from "@/lib/pkulaw-document-actions"
import { useBackgroundTaskStore } from "@/stores/background-task-store"

describe("PKULAW background document task", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useBackgroundTaskStore.setState({ tasks: [] })
  })

  it("registers a cancellable persistent background task before processing", async () => {
    let resolveRun!: (value: PkulawDocumentActionResult) => void
    mocks.runPkulawDocumentAction.mockImplementation(({ signal, onStatus }) => {
      expect(signal.aborted).toBe(false)
      onStatus("正在提取法条引用...")
      return new Promise((resolve) => { resolveRun = resolve })
    })

    const promise = startPkulawDocumentTask({
      action: "verify_provisions",
      casePath: "/case",
      filePath: "/case/文书.md",
      config: {} as never,
      selection: { text: "《民法典》第二条" },
    })
    const task = useBackgroundTaskStore.getState().tasks[0]

    expect(task).toMatchObject({
      taskType: "pkulaw-document",
      label: "法条校验：文书.md",
      sourceFilePath: "/case/文书.md",
      status: "running",
      progress: "正在提取法条引用...",
    })
    expect(getPkulawDocumentTaskAction(task)).toBe("verify_provisions")

    resolveRun({
      action: "verify_provisions",
      outputPath: null,
      usedSelection: true,
      changed: false,
    })
    await expect(promise).resolves.toMatchObject({ changed: false })
    expect(useBackgroundTaskStore.getState().tasks[0]?.status).toBe("done")
  })

  it("exposes cancellation through the background task instead of a mounted page", async () => {
    let capturedSignal: AbortSignal | undefined
    let resolveRun!: (value: PkulawDocumentActionResult) => void
    mocks.runPkulawDocumentAction.mockImplementation(({ signal }) => {
      capturedSignal = signal
      return new Promise((resolve) => { resolveRun = resolve })
    })

    const promise = startPkulawDocumentTask({
      action: "get_linked_content",
      casePath: "/case",
      filePath: "/case/链接.md",
      config: {} as never,
    })
    const task = useBackgroundTaskStore.getState().tasks[0]!
    task.abort()

    expect(capturedSignal?.aborted).toBe(true)
    resolveRun({
      action: "get_linked_content",
      outputPath: null,
      usedSelection: false,
      changed: false,
    })
    await expect(promise).resolves.toBeNull()
  })

  it("publishes an in-place file revision without opening a duplicate editor tab", async () => {
    mocks.runPkulawDocumentAction.mockResolvedValue({
      action: "verify_provisions",
      outputPath: "/case/文书.md",
      usedSelection: false,
      changed: true,
    })

    await startPkulawDocumentTask({
      action: "verify_provisions",
      casePath: "/case",
      filePath: "/case/文书.md",
      content: "原文",
      config: {} as never,
    })

    const task = useBackgroundTaskStore.getState().tasks[0]!
    expect(mocks.publishFileRevision).toHaveBeenCalledWith(
      "/case",
      "/case/文书.md",
      task.id,
    )
    expect(mocks.openFileTab).not.toHaveBeenCalled()
    expect(mocks.showToast).toHaveBeenCalledWith("已完成法条校验，并更新原文", "success")
  })
})
