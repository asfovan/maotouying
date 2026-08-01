import { beforeEach, describe, expect, it, vi } from "vitest"
import type { TimelineExtractionTaskResult } from "@/lib/timeline-task"
import type { LlmConfig } from "@/stores/app-store"

const mocks = vi.hoisted(() => ({
  runTimelineExtractionTask: vi.fn(),
  showErrorToast: vi.fn(),
  showToast: vi.fn(),
}))

vi.mock("@/lib/timeline-task", () => ({
  runTimelineExtractionTask: mocks.runTimelineExtractionTask,
}))

vi.mock("@/stores/toast-store", () => ({
  showErrorToast: mocks.showErrorToast,
  showToast: mocks.showToast,
}))

import { useTimelineGenerationStore } from "@/stores/timeline-generation-store"

const LLM_CONFIG = {} as LlmConfig

function completedResult(): TimelineExtractionTaskResult {
  return {
    taskId: "timeline-extraction-test",
    status: "completed",
    extractedCount: 1,
    mergedCount: 1,
    timeRange: null,
    sampleEvents: [],
    sourceFiles: ["timeline/材料.pdf"],
    failedFiles: [],
    durationMs: 10,
  }
}

describe("timeline-generation-store", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useTimelineGenerationStore.setState({
      casePath: null,
      progress: null,
      pendingGenerationTarget: null,
      abortController: null,
    })
  })

  it("aborts the active task and immediately clears generation UI state", async () => {
    let resolveTask!: (result: TimelineExtractionTaskResult) => void
    const task = new Promise<TimelineExtractionTaskResult>((resolve) => {
      resolveTask = resolve
    })
    let taskSignal: AbortSignal | undefined
    let reportProgress: ((progress: {
      totalFiles: number
      processedFiles: number
      currentFile: string
      extractedEvents: number
      status: "extracting"
    }) => void) | undefined

    mocks.runTimelineExtractionTask.mockImplementation((_input, context) => {
      taskSignal = context.abortSignal
      reportProgress = context.onProgress
      return task
    })

    const run = useTimelineGenerationStore.getState().startGeneration({
      casePath: "/cases/demo",
      mode: "generate",
      config: LLM_CONFIG,
    })
    await Promise.resolve()

    reportProgress?.({
      totalFiles: 1,
      processedFiles: 0,
      currentFile: "timeline/材料.pdf",
      extractedEvents: 0,
      status: "extracting",
    })
    expect(useTimelineGenerationStore.getState().progress?.currentFile)
      .toBe("timeline/材料.pdf")

    useTimelineGenerationStore.getState().cancelGeneration()

    expect(taskSignal?.aborted).toBe(true)
    expect(useTimelineGenerationStore.getState()).toMatchObject({
      abortController: null,
      progress: null,
    })
    expect(mocks.showToast).toHaveBeenCalledWith("已取消时间线生成。", "info")

    reportProgress?.({
      totalFiles: 1,
      processedFiles: 1,
      currentFile: "",
      extractedEvents: 1,
      status: "extracting",
    })
    expect(useTimelineGenerationStore.getState().progress).toBeNull()

    resolveTask(completedResult())
    await expect(run).resolves.toBe(false)
    expect(useTimelineGenerationStore.getState().progress).toBeNull()
    expect(mocks.showToast).toHaveBeenCalledTimes(1)
  })

  it("preserves membership errors instead of reporting a generic upstream failure", async () => {
    mocks.runTimelineExtractionTask.mockResolvedValue({
      taskId: "timeline-extraction-test",
      status: "failed",
      extractedCount: 0,
      mergedCount: 0,
      timeRange: null,
      sampleEvents: [],
      sourceFiles: [],
      failedFiles: [],
      durationMs: 10,
      error: {
        code: "MEMBERSHIP_REQUIRED",
        message: "MEMBERSHIP_REQUIRED: 当前账号尚未开通猫头鹰会员。",
      },
    } satisfies TimelineExtractionTaskResult)

    await expect(useTimelineGenerationStore.getState().startGeneration({
      casePath: "/cases/demo",
      mode: "generate",
      config: LLM_CONFIG,
    })).resolves.toBe(false)

    expect(mocks.showErrorToast).toHaveBeenCalledWith(
      expect.objectContaining({
        code: "MEMBERSHIP_REQUIRED",
        title: "需要猫头鹰会员",
        detail: "当前账号尚未开通猫头鹰会员。",
      }),
      { operation: "生成时间线" },
    )
    expect(useTimelineGenerationStore.getState().progress).toMatchObject({
      status: "error",
      errorTitle: "需要猫头鹰会员",
      error: expect.stringContaining("开通猫头鹰会员后即可使用 AI 能力"),
    })
    expect(mocks.showToast).not.toHaveBeenCalled()
  })
})
