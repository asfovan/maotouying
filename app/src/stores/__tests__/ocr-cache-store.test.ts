import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  beginSharedOcrBatch: vi.fn(),
  getOcrAvailability: vi.fn(),
  clearGlobalOcrCacheForDirectory: vi.fn(),
  clearInvalidGlobalOcrCacheForDirectory: vi.fn(),
  finishSharedOcrBatch: vi.fn(),
  getOcrDirectoryStats: vi.fn(),
  isOcrConflictErrorMessage: vi.fn(),
  runOcrCache: vi.fn(),
  bumpDataVersion: vi.fn(),
}))

vi.mock("@/hooks/use-llm-config-for-ocr", () => ({
  getOcrAvailability: mocks.getOcrAvailability,
}))

vi.mock("@/lib/ocr-cache", () => ({
  beginSharedOcrBatch: mocks.beginSharedOcrBatch,
  clearGlobalOcrCacheForDirectory: mocks.clearGlobalOcrCacheForDirectory,
  clearInvalidGlobalOcrCacheForDirectory: mocks.clearInvalidGlobalOcrCacheForDirectory,
  finishSharedOcrBatch: mocks.finishSharedOcrBatch,
  getOcrDirectoryStats: mocks.getOcrDirectoryStats,
  isOcrConflictErrorMessage: mocks.isOcrConflictErrorMessage,
  runOcrCache: mocks.runOcrCache,
}))

vi.mock("@/stores/app-store", () => ({
  useAppStore: {
    getState: () => ({
      bumpDataVersion: mocks.bumpDataVersion,
    }),
  },
}))

import { useOcrCacheStore } from "@/stores/ocr-cache-store"

describe("ocr-cache-store", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.isOcrConflictErrorMessage.mockReturnValue(false)
    useOcrCacheStore.setState({
      casePath: "",
      phase: "idle",
      targetDir: "",
      progress: null,
      abortController: null,
      lastMode: "full",
      error: null,
      totalFiles: 0,
      incrementalFiles: 0,
      staleCacheFiles: 0,
    })
  })

  it("keeps an active OCR task when the same case view remounts", () => {
    const controller = new AbortController()

    useOcrCacheStore.setState({
      casePath: "/cases/demo",
      phase: "processing",
      targetDir: "/cases/demo/materials",
      progress: {
        done: 1,
        total: 3,
        currentFile: "materials/合同.pdf",
        failures: [],
      },
      abortController: controller,
      lastMode: "incremental",
      totalFiles: 3,
      incrementalFiles: 2,
      staleCacheFiles: 0,
    })

    useOcrCacheStore.getState().initializeForCase("/cases/demo")

    expect(useOcrCacheStore.getState()).toMatchObject({
      casePath: "/cases/demo",
      phase: "processing",
      targetDir: "/cases/demo/materials",
      progress: {
        done: 1,
        total: 3,
        currentFile: "materials/合同.pdf",
        failures: [],
      },
      abortController: controller,
      lastMode: "incremental",
    })
  })

  it("aborts and resets OCR state when switching to another case", () => {
    const controller = new AbortController()
    const abortSpy = vi.spyOn(controller, "abort")

    useOcrCacheStore.setState({
      casePath: "/cases/old",
      phase: "processing",
      targetDir: "/cases/old/materials",
      progress: {
        done: 2,
        total: 5,
        currentFile: "materials/旧合同.pdf",
        failures: [],
      },
      abortController: controller,
      error: "old error",
      totalFiles: 5,
      incrementalFiles: 3,
      staleCacheFiles: 1,
    })

    useOcrCacheStore.getState().initializeForCase("/cases/new")

    expect(abortSpy).toHaveBeenCalledTimes(1)
    expect(useOcrCacheStore.getState()).toMatchObject({
      casePath: "/cases/new",
      phase: "idle",
      targetDir: "/cases/new",
      progress: null,
      abortController: null,
      error: null,
      totalFiles: 0,
      incrementalFiles: 0,
      staleCacheFiles: 0,
    })
  })

  it("does not rescan over an active OCR task for the same case and directory", async () => {
    useOcrCacheStore.setState({
      casePath: "/cases/demo",
      phase: "processing",
      targetDir: "/cases/demo/materials",
      progress: {
        done: 1,
        total: 4,
        currentFile: "materials/合同.pdf",
        failures: [],
      },
      abortController: new AbortController(),
    })

    await useOcrCacheStore.getState().scanDir("/cases/demo", "/cases/demo/materials")

    expect(mocks.getOcrDirectoryStats).not.toHaveBeenCalled()
    expect(useOcrCacheStore.getState()).toMatchObject({
      casePath: "/cases/demo",
      phase: "processing",
      targetDir: "/cases/demo/materials",
      progress: {
        done: 1,
        total: 4,
        currentFile: "materials/合同.pdf",
        failures: [],
      },
    })
  })

  it("does not rescan over an active OCR task for the same case even if another directory is requested", async () => {
    useOcrCacheStore.setState({
      casePath: "/cases/demo",
      phase: "processing",
      targetDir: "/cases/demo/materials",
      progress: {
        done: 2,
        total: 6,
        currentFile: "materials/合同.pdf",
        failures: [],
      },
      abortController: new AbortController(),
    })

    await useOcrCacheStore.getState().scanDir("/cases/demo", "/cases/demo")

    expect(mocks.getOcrDirectoryStats).not.toHaveBeenCalled()
    expect(useOcrCacheStore.getState()).toMatchObject({
      casePath: "/cases/demo",
      phase: "processing",
      targetDir: "/cases/demo/materials",
      progress: {
        done: 2,
        total: 6,
        currentFile: "materials/合同.pdf",
        failures: [],
      },
    })
  })
})
