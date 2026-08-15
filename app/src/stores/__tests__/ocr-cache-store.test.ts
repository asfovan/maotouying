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
  clearGlobalOcrCacheForDirectory: vi.fn(),
  clearInvalidGlobalOcrCacheForDirectory: vi.fn(),
  finishSharedOcrBatch: vi.fn(),
  getGlobalOcrCacheClearSummaryForDirectory: vi.fn(),
  getOcrDirectoryStats: vi.fn(),
  isOcrConflictErrorMessage: vi.fn(),
  runOcrCache: vi.fn(),
}))

vi.mock("@/hooks/use-llm-config-for-ocr", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/hooks/use-llm-config-for-ocr")>()
  return { ...original, getOcrAvailability: mocks.getOcrAvailability }
})

vi.mock("@/lib/ocr-cache", () => ({
  beginSharedOcrBatch: mocks.beginSharedOcrBatch,
  clearGlobalOcrCacheForDirectory: mocks.clearGlobalOcrCacheForDirectory,
  clearInvalidGlobalOcrCacheForDirectory: mocks.clearInvalidGlobalOcrCacheForDirectory,
  finishSharedOcrBatch: mocks.finishSharedOcrBatch,
  getGlobalOcrCacheClearSummaryForDirectory: mocks.getGlobalOcrCacheClearSummaryForDirectory,
  getOcrDirectoryStats: mocks.getOcrDirectoryStats,
  isOcrConflictErrorMessage: mocks.isOcrConflictErrorMessage,
  runOcrCache: mocks.runOcrCache,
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
    targetDir: "",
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
    runTargetDir: null,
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
    mocks.clearGlobalOcrCacheForDirectory.mockResolvedValue({
      deletedCount: 0,
      textCacheDeletedCount: 0,
      checkpointDeletedCount: 0,
    })
    mocks.clearInvalidGlobalOcrCacheForDirectory.mockResolvedValue({ deletedCount: 0 })
    mocks.getGlobalOcrCacheClearSummaryForDirectory.mockResolvedValue({
      textCacheCount: 0,
      checkpointCount: 0,
      totalCount: 0,
    })
    resetStore()
  })

  it("reuses the in-memory snapshot for the same case, directory, data version and OCR config", async () => {
    mocks.getOcrDirectoryStats.mockResolvedValue(stats(4, 2))
    const store = useOcrCacheStore.getState()

    store.initializeForCase("/cases/demo")
    await store.scanDir("/cases/demo", "/cases/demo")
    await useOcrCacheStore.getState().scanDir("/cases/demo", "/cases/demo")

    expect(mocks.getOcrDirectoryStats).toHaveBeenCalledTimes(1)
    expect(useOcrCacheStore.getState()).toMatchObject({
      statsStatus: "ready",
      statsSnapshot: { totalFiles: 4, incrementalFiles: 2, cachedFiles: 2 },
    })
  })

  it("refreshes when the directory, data version or OCR compatibility signature changes", async () => {
    mocks.getOcrDirectoryStats.mockResolvedValue(stats(2, 1))
    const store = useOcrCacheStore.getState()
    store.initializeForCase("/cases/demo")

    await store.scanDir("/cases/demo", "/cases/demo")
    store.setTargetDir("/cases/demo/materials")
    await useOcrCacheStore.getState().scanDir("/cases/demo", "/cases/demo/materials")
    appState.dataVersion += 1
    await useOcrCacheStore.getState().scanDir("/cases/demo", "/cases/demo/materials")
    mocks.getOcrAvailability.mockReturnValue({
      engine: "baidu",
      config: { ...OCR_CONFIG, acceptedBackends: ["baidu:document_parse"] },
    })
    await useOcrCacheStore.getState().scanDir("/cases/demo", "/cases/demo/materials")

    expect(mocks.getOcrDirectoryStats).toHaveBeenCalledTimes(4)
  })

  it("keeps the previous snapshot visible during a forced refresh", async () => {
    mocks.getOcrDirectoryStats.mockResolvedValueOnce(stats(5, 3))
    await useOcrCacheStore.getState().scanDir("/cases/demo", "/cases/demo")
    const refresh = deferred<ReturnType<typeof stats>>()
    mocks.getOcrDirectoryStats.mockReturnValueOnce(refresh.promise)

    const pending = useOcrCacheStore.getState().scanDir("/cases/demo", "/cases/demo", { force: true })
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
    mocks.getOcrDirectoryStats
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)

    const firstPending = useOcrCacheStore.getState().scanDir("/cases/demo", "/cases/demo")
    useOcrCacheStore.getState().setTargetDir("/cases/demo/materials")
    const secondPending = useOcrCacheStore.getState().scanDir("/cases/demo", "/cases/demo/materials")
    second.resolve(stats(3, 1))
    await secondPending
    first.resolve(stats(99, 99))
    await firstPending

    expect(useOcrCacheStore.getState()).toMatchObject({
      targetDir: "/cases/demo/materials",
      statsSnapshot: { totalFiles: 3, incrementalFiles: 1 },
    })
  })

  it("retains the old snapshot when a refresh fails", async () => {
    mocks.getOcrDirectoryStats.mockResolvedValueOnce(stats(7, 2))
    await useOcrCacheStore.getState().scanDir("/cases/demo", "/cases/demo")
    mocks.getOcrDirectoryStats.mockRejectedValueOnce(new Error("scan failed"))

    await useOcrCacheStore.getState().scanDir("/cases/demo", "/cases/demo", { force: true })

    expect(useOcrCacheStore.getState()).toMatchObject({
      statsStatus: "error",
      scanError: "scan failed",
      statsSnapshot: { totalFiles: 7, incrementalFiles: 2 },
    })
  })

  it("keeps OCR running in the store, publishes background progress, and opens the OCR view", async () => {
    const run = deferred<{ succeededCount: number; failures: [] }>()
    mocks.runOcrCache.mockImplementation(async (_casePath, _targetDir, _config, options) => {
      options.onProgress({
        done: 1,
        total: 3,
        currentFile: "materials/a.pdf",
        detail: "正在识别 PDF 第 61-70 页...",
        failures: [],
      })
      return run.promise
    })
    mocks.getOcrDirectoryStats.mockResolvedValue(stats(3, 0))
    useOcrCacheStore.setState({ casePath: "/cases/demo", targetDir: "/cases/demo/materials" })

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
    mocks.runOcrCache.mockImplementation(async (_casePath, _targetDir, _config, options) => (
      new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(new DOMException("cancelled", "AbortError")))
      })
    ))
    useOcrCacheStore.setState({ casePath: "/cases/demo", targetDir: "/cases/demo/materials" })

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
    mocks.runOcrCache.mockImplementation(async (_casePath, _targetDir, _config, options) => (
      new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(new DOMException("cancelled", "AbortError")))
      })
    ))
    useOcrCacheStore.setState({ casePath: "/cases/demo", targetDir: "/cases/demo/materials" })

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
    mocks.runOcrCache.mockImplementationOnce(async () => {
      stopAuthenticationRuntime("账号已切换，OCR 已停止")
      return { succeededCount: 1, failures: [] }
    })
    useOcrCacheStore.setState({ casePath: "/cases/demo", targetDir: "/cases/demo/materials" })

    await useOcrCacheStore.getState().startOcr("/cases/demo", "full")
    expect(useOcrCacheStore.getState().phase).toBe("done")

    mocks.runOcrCache.mockResolvedValueOnce({ succeededCount: 0, failures: [] })
    await useOcrCacheStore.getState().startOcr("/cases/demo", "full")

    expect(mocks.runOcrCache).toHaveBeenCalledTimes(2)
  })

  it("keeps execution errors separate from directory scan errors", async () => {
    mocks.runOcrCache.mockRejectedValue(new Error("OCR provider failed"))
    useOcrCacheStore.setState({
      casePath: "/cases/demo",
      targetDir: "/cases/demo/materials",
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

  it("aborts and removes the old case task when switching cases", () => {
    const controller = new AbortController()
    const abortSpy = vi.spyOn(controller, "abort")
    useOcrCacheStore.setState({
      casePath: "/cases/old",
      phase: "processing",
      targetDir: "/cases/old/materials",
      abortController: controller,
      taskId: "ocr-old",
      statsSnapshots: { old: { ...stats(1, 1), key: "old", casePath: "/cases/old", targetDir: "/cases/old", dataVersion: 0, configSignature: "x", scannedAt: 1, cacheEntryCount: 0, checkpointEntryCount: 0 } },
    })

    useOcrCacheStore.getState().initializeForCase("/cases/new")

    expect(abortSpy).toHaveBeenCalledTimes(1)
    expect(backgroundState.removeTask).toHaveBeenCalledWith("ocr-old")
    expect(useOcrCacheStore.getState()).toMatchObject({
      casePath: "/cases/new",
      phase: "idle",
      targetDir: "/cases/new",
      taskId: null,
      statsSnapshots: {},
    })
  })
})
