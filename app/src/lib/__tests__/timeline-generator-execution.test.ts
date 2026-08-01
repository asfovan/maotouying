import { beforeEach, describe, expect, it, vi } from "vitest"
import type { WorkflowRunPermit } from "@/lib/workflow-authorization"
import type { LlmConfig } from "@/stores/app-store"

const TEST_PERMIT = {} as WorkflowRunPermit

const mocks = vi.hoisted(() => ({
  getFileFingerprint: vi.fn(),
  readFile: vi.fn(),
  getOcrAvailabilityFromConfig: vi.fn(),
  readCaseDocumentText: vi.fn(),
  streamChat: vi.fn(),
  readTimelineEvents: vi.fn(),
  removeGeneratedTimelineSource: vi.fn(),
  replaceGeneratedTimelineEventsForSource: vi.fn(),
  readTimelineIndex: vi.fn(),
  removeTimelineRecord: vi.fn(),
  upsertTimelineRecord: vi.fn(),
  listTimelineWorkspaceFiles: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  getFileFingerprint: mocks.getFileFingerprint,
  readFile: mocks.readFile,
}))

vi.mock("@/hooks/use-llm-config-for-ocr", () => ({
  getOcrAvailabilityFromConfig: mocks.getOcrAvailabilityFromConfig,
}))

vi.mock("@/lib/document-text", () => ({
  readCaseDocumentText: mocks.readCaseDocumentText,
}))

vi.mock("@/lib/llm-client", () => ({
  streamChat: mocks.streamChat,
}))

vi.mock("@/lib/timeline-events-persistence", () => ({
  readTimelineEvents: mocks.readTimelineEvents,
  removeGeneratedTimelineSource: mocks.removeGeneratedTimelineSource,
  replaceGeneratedTimelineEventsForSource: mocks.replaceGeneratedTimelineEventsForSource,
}))

vi.mock("@/lib/timeline-index", () => ({
  isTimelineRecordCurrent: vi.fn(() => false),
  readTimelineIndex: mocks.readTimelineIndex,
  removeTimelineRecord: mocks.removeTimelineRecord,
  timelineFingerprintsEqual: vi.fn(() => true),
  upsertTimelineRecord: mocks.upsertTimelineRecord,
}))

vi.mock("@/lib/timeline-files", () => ({
  listTimelineWorkspaceFiles: mocks.listTimelineWorkspaceFiles,
}))

vi.mock("@/lib/workflow-authorization", () => ({
  assertWorkflowRunPermit: vi.fn(),
}))

import { generateTimeline, type TimelineGenerationProgress } from "@/lib/timeline-generator"
import { createAppError } from "@/lib/app-error"

const CONFIG = {} as LlmConfig
const FINGERPRINT = {
  sizeBytes: 20,
  modifiedNs: "1",
  sha256: "abc",
}

function timelineFile(name: string) {
  return {
    absolutePath: `/cases/demo/timeline/${name}`,
    relativePath: `timeline/${name}`,
    name,
    fingerprint: FINGERPRINT,
  }
}

function submitOneEvent(callbacks: {
  onToolCalls?: (calls: Array<{
    id: string
    type: "function"
    function: { name: string; arguments: string }
  }>) => void
  onDone: () => void
}) {
  callbacks.onToolCalls?.([{
    id: crypto.randomUUID(),
    type: "function",
    function: {
      name: "submit_timeline_events",
      arguments: JSON.stringify({
        events: [{
          date: "2024-01-01",
          event: "签订合同",
          source: "timeline/source.md",
          excerpt: "2024年1月1日签订合同",
        }],
      }),
    },
  }])
  callbacks.onDone()
}

describe("timeline generation execution", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.readTimelineIndex.mockResolvedValue({ processedFiles: [] })
    mocks.readTimelineEvents.mockResolvedValue([])
    mocks.getFileFingerprint.mockResolvedValue(FINGERPRINT)
    mocks.getOcrAvailabilityFromConfig.mockReturnValue({ config: {} })
    mocks.replaceGeneratedTimelineEventsForSource.mockResolvedValue(undefined)
    mocks.upsertTimelineRecord.mockResolvedValue(undefined)
  })

  it("limits all document chunks to three concurrent LLM requests", async () => {
    const files = [timelineFile("a.md"), timelineFile("b.md")]
    const text = "字".repeat(25_000)
    let active = 0
    let maxActive = 0

    mocks.listTimelineWorkspaceFiles.mockResolvedValue(files)
    mocks.readFile.mockResolvedValue(text)
    mocks.streamChat.mockImplementation(async (
      _config: unknown,
      _messages: unknown,
      callbacks: Parameters<typeof submitOneEvent>[0],
    ) => {
      active += 1
      maxActive = Math.max(maxActive, active)
      await new Promise((resolve) => setTimeout(resolve, 5))
      submitOneEvent(callbacks)
      active -= 1
    })

    const progress: TimelineGenerationProgress[] = []
    const result = await generateTimeline({
      casePath: "/cases/demo",
      mode: "generate",
      config: CONFIG,
      permit: TEST_PERMIT,
      onProgress: (next) => progress.push(next),
    })

    expect(maxActive).toBe(3)
    expect(mocks.streamChat).toHaveBeenCalledTimes(6)
    expect(result.extractedCount).toBe(6)
    expect(result.failedFiles).toEqual([])
    expect(result.sourceFiles).toEqual(expect.arrayContaining([
      "timeline/a.md",
      "timeline/b.md",
    ]))
    expect(progress).toContainEqual(expect.objectContaining({
      totalChunks: 6,
      processedChunks: 6,
      status: "done",
    }))
  })

  it("does not replace a file when any of its chunks fails", async () => {
    const files = [timelineFile("failed.md"), timelineFile("ok.md")]
    const text = "字".repeat(13_000)
    let callIndex = 0

    mocks.listTimelineWorkspaceFiles.mockResolvedValue(files)
    mocks.readFile.mockResolvedValue(text)
    mocks.streamChat.mockImplementation(async (
      _config: unknown,
      _messages: unknown,
      callbacks: Parameters<typeof submitOneEvent>[0] & { onError: (error: Error) => void },
    ) => {
      callIndex += 1
      if (callIndex === 2) {
        callbacks.onError(new Error("chunk failed"))
        return
      }
      submitOneEvent(callbacks)
    })

    const result = await generateTimeline({
      casePath: "/cases/demo",
      mode: "generate",
      config: CONFIG,
      permit: TEST_PERMIT,
      onProgress: () => {},
    })

    expect(result.failedFiles).toEqual(["timeline/failed.md"])
    expect(result.sourceFiles).toEqual(["timeline/ok.md"])
    expect(mocks.replaceGeneratedTimelineEventsForSource).not.toHaveBeenCalledWith(
      "/cases/demo",
      "timeline/failed.md",
      expect.anything(),
      TEST_PERMIT,
    )
    expect(mocks.replaceGeneratedTimelineEventsForSource).toHaveBeenCalledWith(
      "/cases/demo",
      "timeline/ok.md",
      expect.any(Array),
      TEST_PERMIT,
    )
    expect(mocks.upsertTimelineRecord).toHaveBeenCalledWith(
      "/cases/demo",
      expect.objectContaining({
        relativePath: "timeline/failed.md",
        status: "failed",
        error: "chunk failed",
      }),
    )
  })

  it("stops the whole run when the LLM membership gate rejects a chunk", async () => {
    const file = timelineFile("member-only.md")
    mocks.listTimelineWorkspaceFiles.mockResolvedValue([file])
    mocks.readFile.mockResolvedValue("2024年1月1日签订合同")
    mocks.streamChat.mockRejectedValue(
      createAppError("MEMBERSHIP_REQUIRED", "当前账号尚未开通猫头鹰会员。"),
    )

    await expect(generateTimeline({
      casePath: "/cases/demo",
      mode: "generate",
      config: CONFIG,
      permit: TEST_PERMIT,
      onProgress: () => {},
    })).rejects.toMatchObject({
      code: "MEMBERSHIP_REQUIRED",
      title: "需要猫头鹰会员",
    })

    expect(mocks.replaceGeneratedTimelineEventsForSource).not.toHaveBeenCalled()
    expect(mocks.upsertTimelineRecord).not.toHaveBeenCalledWith(
      "/cases/demo",
      expect.objectContaining({ status: "failed" }),
    )
  })

  it("forwards OCR detail and reports chunk-level progress", async () => {
    const file = timelineFile("scan.pdf")
    const progress: TimelineGenerationProgress[] = []

    mocks.listTimelineWorkspaceFiles.mockResolvedValue([file])
    mocks.readCaseDocumentText.mockImplementation(async (options: {
      onProgress?: (progress: { message: string }) => void
    }) => {
      options.onProgress?.({ message: "正在识别 PDF 第 1–10 页..." })
      return { text: "2024年1月1日签订合同", source: "ocr" }
    })
    mocks.streamChat.mockImplementation(async (
      _config: unknown,
      _messages: unknown,
      callbacks: Parameters<typeof submitOneEvent>[0],
    ) => submitOneEvent(callbacks))

    await generateTimeline({
      casePath: "/cases/demo",
      mode: "generate",
      config: CONFIG,
      permit: TEST_PERMIT,
      onProgress: (next) => progress.push(next),
    })

    expect(progress).toContainEqual(expect.objectContaining({
      currentFile: "timeline/scan.pdf",
      detail: "正在识别 PDF 第 1–10 页...",
    }))
    expect(progress).toContainEqual(expect.objectContaining({
      currentFile: "timeline/scan.pdf",
      currentChunk: 1,
      currentFileChunks: 1,
      totalChunks: 1,
    }))
    expect(progress).toContainEqual(expect.objectContaining({
      processedChunks: 1,
      totalChunks: 1,
      status: "done",
    }))
  })
})
