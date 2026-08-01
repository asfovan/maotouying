import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  runTimelineExtractionTask: vi.fn(),
}))

vi.mock("@/lib/timeline-task", () => ({
  runTimelineExtractionTask: mocks.runTimelineExtractionTask,
}))

import { runTimelineExtractionTool } from "@/lib/ai-tools/run-timeline-extraction"
import { useAnalysisResultStore } from "@/stores/analysis-result-store"
import { useAuthStore } from "@/stores/auth-store"
import { useWorkflowEntitlementStore } from "@/stores/workflow-entitlement-store"
import type { TimelineExtractionTaskResult } from "@/lib/timeline-task"
import type { TimelineGenerationProgress } from "@/lib/timeline-generator"
import type { TimelineEvent } from "@/types/timeline"

function setTimelineLease(isVip: boolean) {
  useWorkflowEntitlementStore.setState({
    status: "valid",
    lease: {
      status: "valid",
      kid: "test",
      userId: isVip ? 1 : 2,
      product: "lawyer",
      isVip,
      vipExpiresAt: null,
      enabledWorkflows: ["timeline"],
      allowedWorkflows: isVip ? ["timeline"] : [],
      freeWorkflows: [],
      issuedAtMs: Date.now(),
      notBeforeMs: Date.now(),
      expiresAtMs: Date.now() + 60_000,
    },
    error: null,
    refreshError: null,
  })
}

function createEvent(index: number): TimelineEvent {
  return {
    id: `event-${index}`,
    date: `2024-01-${String(index + 1).padStart(2, "0")}`,
    dateConfidence: "exact",
    event: `第 ${index + 1} 条时间线事件，包含较长说明用于测试工具返回截断。`,
    parties: ["甲方", "乙方"],
    refs: [`materials/${index + 1}.md`],
    createdAt: "2026-05-01T00:00:00.000Z",
    updatedAt: "2026-05-01T00:00:00.000Z",
  }
}

function createResult(): TimelineExtractionTaskResult {
  return {
    taskId: "timeline-extraction-1",
    status: "completed",
    extractedCount: 12,
    mergedCount: 42,
    timeRange: { earliest: "2024-01-01", latest: "2024-01-12" },
    sampleEvents: Array.from({ length: 12 }, (_, index) => createEvent(index)),
    sourceFiles: Array.from({ length: 12 }, (_, index) => `materials/${index + 1}.md`),
    durationMs: 1234,
  }
}

describe("run_timeline_extraction tool", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAnalysisResultStore.getState().reset()
    useAuthStore.setState({
      status: "authenticated",
      user: {
        id: 1,
        email: "vip@example.com",
        username: "vip",
      },
    })
    setTimelineLease(true)
    mocks.runTimelineExtractionTask.mockResolvedValue(createResult())
  })

  afterEach(() => {
    vi.restoreAllMocks()
    useAuthStore.setState({ status: "unauthenticated", user: null })
    useWorkflowEntitlementStore.setState({ status: "missing", lease: null })
  })

  it("returns a compact summary and stores the full result", async () => {
    const result = await runTimelineExtractionTool.execute(
      { scope: "case" },
      {
        casePath: "/cases/demo",
        conversationId: "conv-1",
        messageId: "msg-1",
      },
    )
    const parsed = JSON.parse(result) as {
      resultId: string
      extractedCount: number
      mergedCount: number
      sampleEvents: unknown[]
      sourceFiles: string[]
    }

    expect(new TextEncoder().encode(result).length).toBeLessThan(4000)
    expect(parsed.extractedCount).toBe(12)
    expect(parsed.mergedCount).toBe(42)
    expect(parsed.sampleEvents).toHaveLength(10)
    expect(parsed.sourceFiles).toHaveLength(10)
    expect(useAnalysisResultStore.getState().get(parsed.resultId)).toMatchObject({
      conversationId: "conv-1",
      messageId: "msg-1",
      analysisType: "timeline_extraction",
      data: {
        type: "timeline_extraction",
        casePath: "/cases/demo",
        taskInput: { scope: "case" },
      },
    })
  })

  it("passes structured progress updates through tool context", async () => {
    const onProgress = vi.fn()
    mocks.runTimelineExtractionTask.mockImplementation(async (
      _input: unknown,
      ctx: { onProgress?: (progress: TimelineGenerationProgress) => void },
    ) => {
      ctx.onProgress?.({
        totalFiles: 2,
        processedFiles: 1,
        currentFile: "materials/1.md",
        extractedEvents: 3,
        totalChunks: 10,
        processedChunks: 4,
        currentChunk: 3,
        currentFileChunks: 5,
        status: "extracting",
      })
      return createResult()
    })

    await runTimelineExtractionTool.execute(
      { scope: "case" },
      { casePath: "/cases/demo", onProgress },
    )

    expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({
      message: "正在分析 4/10 段",
      status: "running",
      progressRatio: expect.any(Number),
    }))
  })

  it("returns structured errors from failed tasks", async () => {
    mocks.runTimelineExtractionTask.mockResolvedValue({
      ...createResult(),
      status: "failed",
      extractedCount: 0,
      mergedCount: 0,
      sampleEvents: [],
      sourceFiles: [],
      error: { code: "PATH_NOT_FOUND", message: "路径不存在：materials/missing.md" },
    })

    const result = await runTimelineExtractionTool.execute(
      { scope: "file", path: "materials/missing.md" },
      { casePath: "/cases/demo" },
    )

    expect(JSON.parse(result)).toMatchObject({
      ok: false,
      error: {
        code: "PATH_NOT_FOUND",
        retryable: false,
      },
    })
  })

  it("throws membership failures so the conversation stops immediately", async () => {
    mocks.runTimelineExtractionTask.mockResolvedValue({
      ...createResult(),
      status: "failed",
      extractedCount: 0,
      mergedCount: 0,
      sampleEvents: [],
      sourceFiles: [],
      error: {
        code: "MEMBERSHIP_REQUIRED",
        message: "MEMBERSHIP_REQUIRED: 当前账号尚未开通猫头鹰会员。",
      },
    })

    await expect(runTimelineExtractionTool.execute(
      { scope: "file", path: "materials/笔录.md" },
      { casePath: "/cases/demo" },
    )).rejects.toMatchObject({
      code: "MEMBERSHIP_REQUIRED",
      title: "需要猫头鹰会员",
    })
  })

  it("allows an enabled workflow for non-members and defers LLM access to the kernel", async () => {
    useAuthStore.setState({
      status: "authenticated",
      user: {
        id: 2,
        email: "nonvip@example.com",
        username: "nonvip",
      },
    })
    setTimelineLease(false)

    const result = await runTimelineExtractionTool.execute(
      { scope: "file", path: "materials/笔录.md" },
      { casePath: "/cases/demo" },
    )

    expect(JSON.parse(result)).toMatchObject({
      taskId: "timeline-extraction-1",
      extractedCount: 12,
    })
    expect(mocks.runTimelineExtractionTask).toHaveBeenCalledOnce()
  })
})
