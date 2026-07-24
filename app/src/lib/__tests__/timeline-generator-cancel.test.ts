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

import { generateTimeline } from "@/lib/timeline-generator"

describe("timeline generation cancellation", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.readTimelineIndex.mockResolvedValue({ processedFiles: [] })
    mocks.readTimelineEvents.mockResolvedValue([])
    mocks.getOcrAvailabilityFromConfig.mockReturnValue({ config: {} })
  })

  it("discards a late OCR result after cancellation without writing events or index", async () => {
    const fingerprint = {
      sizeBytes: 20,
      modifiedNs: "1",
      sha256: "abc",
    }
    let resolveOcr!: (value: { text: string; source: "ocr" }) => void
    const delayedOcr = new Promise<{ text: string; source: "ocr" }>((resolve) => {
      resolveOcr = resolve
    })
    const controller = new AbortController()
    const progress = vi.fn()

    mocks.listTimelineWorkspaceFiles.mockResolvedValue([{
      absolutePath: "/cases/demo/timeline/照片.png",
      relativePath: "timeline/照片.png",
      name: "照片.png",
      fingerprint,
    }])
    mocks.readCaseDocumentText.mockReturnValue(delayedOcr)

    const generation = generateTimeline({
      casePath: "/cases/demo",
      mode: "generate",
      config: {} as LlmConfig,
      permit: TEST_PERMIT,
      signal: controller.signal,
      onProgress: progress,
    })

    await vi.waitFor(() => {
      expect(mocks.readCaseDocumentText).toHaveBeenCalledWith(expect.objectContaining({
        absoluteFilePath: "/cases/demo/timeline/照片.png",
        owner: "timeline",
        signal: controller.signal,
      }))
    })
    controller.abort()
    resolveOcr({ text: "2024年1月1日签订合同", source: "ocr" })

    await expect(generation).rejects.toMatchObject({ name: "AbortError" })
    expect(mocks.streamChat).not.toHaveBeenCalled()
    expect(mocks.replaceGeneratedTimelineEventsForSource).not.toHaveBeenCalled()
    expect(mocks.upsertTimelineRecord).not.toHaveBeenCalled()
    expect(progress).not.toHaveBeenCalledWith(expect.objectContaining({ status: "done" }))
  })

  it("discards all concurrent chunk results when cancelled", async () => {
    const fingerprint = {
      sizeBytes: 50_000,
      modifiedNs: "1",
      sha256: "abc",
    }
    const controller = new AbortController()
    const pendingStreams: Array<() => void> = []

    mocks.listTimelineWorkspaceFiles.mockResolvedValue([{
      absolutePath: "/cases/demo/timeline/long.md",
      relativePath: "timeline/long.md",
      name: "long.md",
      fingerprint,
    }])
    mocks.readFile.mockResolvedValue("字".repeat(50_000))
    mocks.streamChat.mockImplementation(async (
      _config: unknown,
      _messages: unknown,
      callbacks: {
        onToolCalls?: (calls: Array<{
          id: string
          type: "function"
          function: { name: string; arguments: string }
        }>) => void
        onDone: () => void
      },
    ) => new Promise<void>((resolve) => {
      pendingStreams.push(() => {
        callbacks.onToolCalls?.([{
          id: crypto.randomUUID(),
          type: "function",
          function: {
            name: "submit_timeline_events",
            arguments: JSON.stringify({
              events: [{
                date: "2024-01-01",
                event: "签订合同",
                source: "timeline/long.md",
                excerpt: "签订合同",
              }],
            }),
          },
        }])
        callbacks.onDone()
        resolve()
      })
    }))

    const generation = generateTimeline({
      casePath: "/cases/demo",
      mode: "generate",
      config: {} as LlmConfig,
      permit: TEST_PERMIT,
      signal: controller.signal,
      onProgress: () => {},
    })

    await vi.waitFor(() => {
      expect(pendingStreams).toHaveLength(3)
    })
    controller.abort()
    pendingStreams.forEach((resolve) => resolve())

    await expect(generation).rejects.toMatchObject({ name: "AbortError" })
    expect(mocks.replaceGeneratedTimelineEventsForSource).not.toHaveBeenCalled()
    expect(mocks.upsertTimelineRecord).not.toHaveBeenCalled()
    expect(mocks.getFileFingerprint).not.toHaveBeenCalled()
  })
})
