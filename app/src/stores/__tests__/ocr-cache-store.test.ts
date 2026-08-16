import { beforeEach, describe, expect, it, vi } from "vitest"

const appState = vi.hoisted(() => ({
  currentCase: null as { path: string } | null,
  dataVersion: 0,
  bumpDataVersion: vi.fn(() => { appState.dataVersion += 1 }),
  setActiveView: vi.fn(),
}))

const backgroundState = vi.hoisted(() => ({
  addTask: vi.fn(),
  updateTask: vi.fn(),
  removeTask: vi.fn(),
}))

const mocks = vi.hoisted(() => ({
  beginSharedOcrBatch: vi.fn(),
  getOcrAvailability: vi.fn(),
  clearGlobalOcrCacheForTarget: vi.fn(),
  clearInvalidGlobalOcrCacheForTarget: vi.fn(),
  finishSharedOcrBatch: vi.fn(),
  getGlobalOcrCacheClearSummaryForTarget: vi.fn(),
  getOcrTargetStats: vi.fn(),
  isOcrConflictErrorMessage: vi.fn(),
  runOcrCacheForTarget: vi.fn(),
}))

vi.mock("@/hooks/use-llm-config-for-ocr", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/hooks/use-llm-config-for-ocr")>()
  return { ...original, getOcrAvailability: mocks.getOcrAvailability }
})

vi.mock("@/lib/ocr-cache", () => ({
  beginSharedOcrBatch: mocks.beginSharedOcrBatch,
  clearGlobalOcrCacheForTarget: mocks.clearGlobalOcrCacheForTarget,
  clearInvalidGlobalOcrCacheForTarget: mocks.clearInvalidGlobalOcrCacheForTarget,
  finishSharedOcrBatch: mocks.finishSharedOcrBatch,
  getGlobalOcrCacheClearSummaryForTarget: mocks.getGlobalOcrCacheClearSummaryForTarget,
  getOcrTargetStats: mocks.getOcrTargetStats,
  isOcrConflictErrorMessage: mocks.isOcrConflictErrorMessage,
  runOcrCacheForTarget: mocks.runOcrCacheForTarget,
}))

vi.mock("@/stores/app-store", () => ({
  useAppStore: {
    getState: () => appState,
    subscribe: vi.fn(() => () => {}),
  },
}))

vi.mock("@/stores/background-task-store", () => ({
  useBackgroundTaskStore: { getState: () => backgroundState },
}))

import { useOcrCacheStore } from "@/stores/ocr-cache-store"
import { stopAuthenticationRuntime } from "@/lib/auth-runtime"

const OCR_CONFIG = {
  glm: { engine: "glm" as const, apiUrl: "https://example.com", apiKey: "key", model: "glm-ocr" },
  acceptedBackends: ["glm:glm-ocr"],
}

const directoryTarget = (path: string) => ({ kind: "directory" as const, path })
const fileTarget = (path: string) => ({ kind: "file" as const, path })

function stats(totalFiles: number, incrementalFiles: number) {
  return {
    totalFiles,
    incrementalFiles,
    cachedFiles: totalFiles - incrementalFiles,
    staleCacheFiles: 0,
    durationMs: 12,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function resetStore() {
  useOcrCacheStore.setState({
    casePath: "",
    phase: "idle",
    target: null,
    progress: null,
    abortController: null,
    lastMode: "full",
    executionError: null,
    cacheEntryCount: 0,
    checkpointEntryCount: 0,
    statsStatus: "idle",
    statsSnapshot: null,
    statsSnapshots: {},
    activeStatsKey: null,
    scanError: null,
    taskId: null,
    startedAt: null,
    runTarget: null,
  })
}

describe("ocr-cache-store", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    appState.currentCase = null
    appState.dataVersion = 0
    mocks.getOcrAvailability.mockReturnValue({ engine: "glm", config: OCR_CONFIG })
    mocks.beginSharedOcrBatch.mockReturnValue({ token: "batch", casePath: "/cases/demo" })
    mocks.isOcrConflictErrorMessage.mockReturnValue(false)
    mocks.clearGlobalOcrCacheForTarget.mockResolvedValue({
      deletedCount: 0,
      textCacheDeletedCount: 0,
      checkpointDeletedCount: 0,
    })
    mocks.clearInvalidGlobalOcrCacheForTarget.mockResolvedValue({ deletedCount: 0 })
    mocks.getGlobalOcrCacheClearSummaryForTarget.mockResolvedValue({
      textCacheCount: 0,
      checkpointCount: 0,
      totalCount: 0,
    })
    resetStore()
  })

  it("reuses the in-memory snapshot for the same case, directory, data version and OCR config", async () => {
    mocks.getOcrTargetStats.mockResolvedValue(stats(4, 2))
    const store = useOcrCacheStore.getState()
    const target = directoryTarget("/cases/demo")

    store.initializeForCase("/cases/demo")
    await store.scanTarget("/cases/demo", target)
    await useOcrCacheStore.getState().scanTarget("/cases/demo", target)

    expect(mocks.getOcrTargetStats).toHaveBeenCalledTimes(1)
    expect(useOcrCacheStore.getState()).toMatchObject({
      statsStatus: "ready",
      statsSnapshot: { totalFiles: 4, incrementalFiles: 2, cachedFiles: 2 },
    })
  })

  it("refreshes when the directory, data version or OCR compatibility signature changes", async () => {
    mocks.getOcrTargetStats.mockResolvedValue(stats(2, 1))
    const store = useOcrCacheStore.getState()
    store.initializeForCase("/cases/demo")

    await store.scanTarget("/cases/demo", directoryTarget("/cases/demo"))
    store.setTarget(directoryTarget("/cases/demo/materials"))
    await useOcrCacheStore.getState().scanTarget("/cases/demo", directoryTarget("/cases/demo/materials"))
    appState.dataVersion += 1
    await useOcrCacheStore.getState().scanTarget("/cases/demo", directoryTarget("/cases/demo/materials"))
    mocks.getOcrAvailability.mockReturnValue({
      engine: "baidu",
      config: { ...OCR_CONFIG, acceptedBackends: ["baidu:document_parse"] },
    })
    await useOcrCacheStore.getState().scanTarget("/cases/demo", directoryTarget("/cases/demo/materials"))

    expect(mocks.getOcrTargetStats).toHaveBeenCalledTimes(4)
  })

  it("keeps the previous snapshot visible during a forced refresh", async () => {
    const target = directoryTarget("/cases/demo")
    mocks.getOcrTargetStats.mockResolvedValueOnce(stats(5, 3))
    await useOcrCacheStore.getState().scanTarget("/cases/demo", target)
    const refresh = deferred<ReturnType<typeof stats>>()
    mocks.getOcrTargetStats.mockReturnValueOnce(refresh.promise)

    const pending = useOcrCacheStore.getState().scanTarget("/cases/demo", target, { force: true })
    expect(useOcrCacheStore.getState()).toMatchObject({
      statsStatus: "refreshing",
      statsSnapshot: { totalFiles: 5, incrementalFiles: 3 },
    })

    refresh.resolve(stats(6, 1))
    await pending
    expect(useOcrCacheStore.getState()).toMatchObject({
      statsStatus: "ready",
      statsSnapshot: { totalFiles: 6, incrementalFiles: 1 },
    })
  })

  it("does not let an older directory response overwrite the latest target", async () => {
    const first = deferred<ReturnType<typeof stats>>()
    const second = deferred<ReturnType<typeof stats>>()
    mocks.getOcrTargetStats
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)

    const firstPending = useOcrCacheStore.getState().scanTarget("/cases/demo", directoryTarget("/cases/demo"))
    useOcrCacheStore.getState().setTarget(directoryTarget("/cases/demo/materials"))
    const secondPending = useOcrCacheStore.getState().scanTarget("/cases/demo", directoryTarget("/cases/demo/materials"))
    second.resolve(stats(3, 1))
    await secondPending
    first.resolve(stats(99, 99))
    await firstPending

    expect(useOcrCacheStore.getState()).toMatchObject({
      target: directoryTarget("/cases/demo/materials"),
      statsSnapshot: { totalFiles: 3, incrementalFiles: 1 },
    })
  })

  it("retains the old snapshot when a refresh fails", async () => {
    const target = directoryTarget("/cases/demo")
    mocks.getOcrTargetStats.mockResolvedValueOnce(stats(7, 2))
    await useOcrCacheStore.getState().scanTarget("/cases/demo", target)
    mocks.getOcrTargetStats.mockRejectedValueOnce(new Error("scan failed"))

    await useOcrCacheStore.getState().scanTarget("/cases/demo", target, { force: true })

    expect(useOcrCacheStore.getState()).toMatchObject({
      statsStatus: "error",
      scanError: "scan failed",
      statsSnapshot: { totalFiles: 7, incrementalFiles: 2 },
    })
  })

  it("keeps OCR running in the store, publishes background progress, and opens the OCR view", async () => {
    const run = deferred<{ succeededCount: number; failures: [] }>()
    mocks.runOcrCacheForTarget.mockImplementation(async (_casePath, _target, _config, options) => {
      options.onProgress({
        done: 1,
        total: 3,
        currentFile: "materials/a.pdf",
        detail: "正在识别 PDF 第 61-70 页...",
        failures: [],
      })
      return run.promise
    })
    mocks.getOcrTargetStats.mockResolvedValue(stats(3, 0))
    useOcrCacheStore.setState({
      casePath: "/cases/demo",
      target: directoryTarget("/cases/demo/materials"),
    })

    const pending = useOcrCacheStore.getState().startOcr("/cases/demo", "incremental")
    await vi.waitFor(() => expect(backgroundState.addTask).toHaveBeenCalledTimes(1))
    const task = backgroundState.addTask.mock.calls[0]?.[0]
    task.open()

    expect(appState.setActiveView).toHaveBeenCalledWith("ocr-cache")
    expect(useOcrCacheStore.getState()).toMatchObject({
      phase: "processing",
      progress: {
        done: 1,
        total: 3,
        currentFile: "materials/a.pdf",
        detail: "正在识别 PDF 第 61-70 页...",
      },
    })
    expect(backgroundState.updateTask).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        progress: "正在识别 PDF 第 61-70 页...",
        progressRatio: 1 / 3,
      }),
    )

    run.resolve({ succeededCount: 3, failures: [] })
    await pending
    expect(useOcrCacheStore.getState().phase).toBe("done")
    expect(backgroundState.updateTask).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({ status: "done", progressRatio: 1 }),
    )
  })

  it("synchronizes cancellation to the page and background task", async () => {
    mocks.runOcrCacheForTarget.mockImplementation(async (_casePath, _target, _config, options) => (
      new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(new DOMException("cancelled", "AbortError")))
      })
    ))
    useOcrCacheStore.setState({
      casePath: "/cases/demo",
      target: directoryTarget("/cases/demo/materials"),
    })

    const pending = useOcrCacheStore.getState().startOcr("/cases/demo", "full")
    await vi.waitFor(() => expect(useOcrCacheStore.getState().phase).toBe("processing"))
    const taskId = useOcrCacheStore.getState().taskId
    useOcrCacheStore.getState().cancelOcr()

    expect(useOcrCacheStore.getState().phase).toBe("cancelling")
    expect(backgroundState.updateTask).toHaveBeenCalledWith(taskId, {
      progress: "正在停止 OCR 任务…",
    })

    await pending

    expect(useOcrCacheStore.getState()).toMatchObject({
      phase: "cancelled",
      abortController: null,
      taskId: null,
    })
    expect(backgroundState.updateTask).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({ status: "done", progress: "OCR 任务已取消" }),
    )
  })

  it("preserves the authentication stop notice through abort cleanup", async () => {
    mocks.runOcrCacheForTarget.mockImplementation(async (_casePath, _target, _config, options) => (
      new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(new DOMException("cancelled", "AbortError")))
      })
    ))
    useOcrCacheStore.setState({
      casePath: "/cases/demo",
      target: directoryTarget("/cases/demo/materials"),
    })

    const pending = useOcrCacheStore.getState().startOcr("/cases/demo", "full")
    await vi.waitFor(() => expect(useOcrCacheStore.getState().phase).toBe("processing"))
    stopAuthenticationRuntime("账号已切换，OCR 已停止")
    await pending

    expect(useOcrCacheStore.getState()).toMatchObject({
      phase: "cancelled",
      executionError: "账号已切换，OCR 已停止",
      abortController: null,
    })
  })

  it("consumes a stop notice that arrives while the task is completing successfully", async () => {
    mocks.runOcrCacheForTarget.mockImplementationOnce(async () => {
      stopAuthenticationRuntime("账号已切换，OCR 已停止")
      return { succeededCount: 1, failures: [] }
    })
    useOcrCacheStore.setState({
      casePath: "/cases/demo",
      target: directoryTarget("/cases/demo/materials"),
    })

    await useOcrCacheStore.getState().startOcr("/cases/demo", "full")
    expect(useOcrCacheStore.getState().phase).toBe("done")

    mocks.runOcrCacheForTarget.mockResolvedValueOnce({ succeededCount: 0, failures: [] })
    await useOcrCacheStore.getState().startOcr("/cases/demo", "full")

    expect(mocks.runOcrCacheForTarget).toHaveBeenCalledTimes(2)
  })

  it("keeps execution errors separate from directory scan errors", async () => {
    mocks.runOcrCacheForTarget.mockRejectedValue(new Error("OCR provider failed"))
    useOcrCacheStore.setState({
      casePath: "/cases/demo",
      target: directoryTarget("/cases/demo/materials"),
      scanError: "previous scan issue",
    })

    await useOcrCacheStore.getState().startOcr("/cases/demo", "full")

    expect(useOcrCacheStore.getState()).toMatchObject({
      phase: "error",
      executionError: "OCR provider failed",
      scanError: "previous scan issue",
    })
    expect(backgroundState.updateTask).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({ status: "error", error: "OCR provider failed" }),
    )
  })

  it("keeps the active OCR target locked while a task is running", () => {
    const activeTarget = directoryTarget("/cases/demo/materials")
    useOcrCacheStore.setState({
      casePath: "/cases/demo",
      phase: "processing",
      target: activeTarget,
    })

    expect(useOcrCacheStore.getState().setTarget(fileTarget("/cases/demo/materials/scan.pdf"))).toBe(false)
    expect(useOcrCacheStore.getState().target).toEqual(activeTarget)
    expect(useOcrCacheStore.getState().setTarget(activeTarget)).toBe(true)
  })

  it("rejects excluded or out-of-case OCR preprocessing targets", async () => {
    useOcrCacheStore.getState().initializeForCase("/cases/demo")

    expect(useOcrCacheStore.getState().setTarget(directoryTarget("/cases/demo/drafts"))).toBe(false)
    expect(useOcrCacheStore.getState().setTarget(fileTarget("/cases/demo/exports/result.pdf"))).toBe(false)
    expect(useOcrCacheStore.getState().setTarget(directoryTarget("/cases/demo/notes/archive"))).toBe(false)
    expect(useOcrCacheStore.getState().setTarget(fileTarget("/cases/other/materials/scan.pdf"))).toBe(false)
    expect(useOcrCacheStore.getState().target).toEqual(directoryTarget("/cases/demo"))

    await useOcrCacheStore.getState().scanTarget(
      "/cases/demo",
      fileTarget("/cases/demo/notes/skip.pdf"),
    )

    expect(mocks.getOcrTargetStats).not.toHaveBeenCalled()
    expect(mocks.getGlobalOcrCacheClearSummaryForTarget).not.toHaveBeenCalled()
    expect(useOcrCacheStore.getState()).toMatchObject({
      statsStatus: "error",
      scanError: "OCR 文档预处理不支持 drafts、exports 或 notes 目录中的文件。",
    })
  })

  it("does not start OCR from an excluded target restored from stale state", async () => {
    useOcrCacheStore.setState({
      casePath: "/cases/demo",
      target: directoryTarget("/cases/demo/notes"),
    })

    await useOcrCacheStore.getState().startOcr("/cases/demo", "full")

    expect(mocks.runOcrCacheForTarget).not.toHaveBeenCalled()
    expect(useOcrCacheStore.getState()).toMatchObject({
      phase: "error",
      executionError: "OCR 文档预处理不支持 drafts、exports 或 notes 目录中的文件。",
    })
  })

  it("keeps file and directory statistics under distinct snapshot identities", async () => {
    mocks.getOcrTargetStats.mockResolvedValue(stats(1, 1))
    const directory = directoryTarget("/cases/demo/materials")
    const file = fileTarget("/cases/demo/materials/scan.pdf")

    await useOcrCacheStore.getState().scanTarget("/cases/demo", directory)
    useOcrCacheStore.getState().setTarget(file)
    await useOcrCacheStore.getState().scanTarget("/cases/demo", file)

    expect(mocks.getOcrTargetStats).toHaveBeenCalledTimes(2)
    expect(Object.keys(useOcrCacheStore.getState().statsSnapshots)).toHaveLength(2)
    expect(useOcrCacheStore.getState().statsSnapshot?.target).toEqual(file)
  })

  it("aborts and removes the old case task when switching cases", () => {
    const controller = new AbortController()
    const abortSpy = vi.spyOn(controller, "abort")
    useOcrCacheStore.setState({
      casePath: "/cases/old",
      phase: "processing",
      target: directoryTarget("/cases/old/materials"),
      abortController: controller,
      taskId: "ocr-old",
      statsSnapshots: { old: { ...stats(1, 1), key: "old", casePath: "/cases/old", target: directoryTarget("/cases/old"), dataVersion: 0, configSignature: "x", scannedAt: 1, cacheEntryCount: 0, checkpointEntryCount: 0 } },
    })

    useOcrCacheStore.getState().initializeForCase("/cases/new")

    expect(abortSpy).toHaveBeenCalledTimes(1)
    expect(backgroundState.removeTask).toHaveBeenCalledWith("ocr-old")
    expect(useOcrCacheStore.getState()).toMatchObject({
      casePath: "/cases/new",
      phase: "idle",
      target: directoryTarget("/cases/new"),
      taskId: null,
      statsSnapshots: {},
    })
  })
})
