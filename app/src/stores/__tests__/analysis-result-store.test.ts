import { beforeEach, describe, expect, it } from "vitest"
import { useAnalysisResultStore } from "@/stores/analysis-result-store"
import type { ContractReviewTaskResult } from "@/lib/contract-review-task"
import type { TimelineExtractionTaskResult } from "@/lib/timeline-task"

function createResult(taskId: string): ContractReviewTaskResult {
  return {
    taskId,
    status: "completed",
    riskList: [],
    keyTerms: [],
    summary: "整体中风险。",
    reviewedAt: Date.now(),
    durationMs: 1000,
    sourceFilePath: "/cases/demo/materials/合同.md",
    fileLabel: "materials/合同.md",
  }
}

function createTimelineResult(taskId: string): TimelineExtractionTaskResult {
  return {
    taskId,
    status: "completed",
    extractedCount: 1,
    mergedCount: 1,
    timeRange: { earliest: "2024-01-01", latest: "2024-01-01" },
    sampleEvents: [],
    sourceFiles: ["materials/笔录.md"],
    durationMs: 1000,
  }
}

describe("analysis-result-store", () => {
  beforeEach(() => {
    useAnalysisResultStore.getState().reset()
  })

  it("stores records by result and conversation", () => {
    useAnalysisResultStore.getState().add({
      resultId: "result-1",
      conversationId: "conv-1",
      messageId: "msg-1",
      analysisType: "contract_review",
      data: {
        type: "contract_review",
        taskInput: { path: "materials/合同.md" },
        result: createResult("task-1"),
        sourceFilePath: "/cases/demo/materials/合同.md",
      },
      createdAt: 1,
    })

    expect(useAnalysisResultStore.getState().get("result-1")?.messageId).toBe("msg-1")
    expect(useAnalysisResultStore.getState().byConversation.get("conv-1")).toEqual(["result-1"])
  })

  it("removes all records for a conversation", () => {
    for (const resultId of ["result-1", "result-2"]) {
      useAnalysisResultStore.getState().add({
        resultId,
        conversationId: "conv-1",
        messageId: `msg-${resultId}`,
        analysisType: "contract_review",
        data: {
          type: "contract_review",
          taskInput: { path: "materials/合同.md" },
          result: createResult(resultId),
          sourceFilePath: "/cases/demo/materials/合同.md",
        },
        createdAt: 1,
      })
    }

    useAnalysisResultStore.getState().removeConversation("conv-1")

    expect(useAnalysisResultStore.getState().get("result-1")).toBeUndefined()
    expect(useAnalysisResultStore.getState().get("result-2")).toBeUndefined()
    expect(useAnalysisResultStore.getState().byConversation.has("conv-1")).toBe(false)
  })

  it("stores timeline extraction records", () => {
    useAnalysisResultStore.getState().add({
      resultId: "timeline-result-1",
      conversationId: "conv-1",
      messageId: "msg-1",
      analysisType: "timeline_extraction",
      data: {
        type: "timeline_extraction",
        taskInput: { scope: "file", path: "materials/笔录.md" },
        result: createTimelineResult("task-1"),
        casePath: "/cases/demo",
      },
      createdAt: 1,
    })

    expect(useAnalysisResultStore.getState().get("timeline-result-1")).toMatchObject({
      analysisType: "timeline_extraction",
      data: {
        type: "timeline_extraction",
        casePath: "/cases/demo",
      },
    })
  })
})
