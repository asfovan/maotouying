import { beforeEach, describe, expect, it, vi } from "vitest"
import type { WorkflowRunPermit } from "@/lib/workflow-authorization"

const TEST_PERMIT = {} as WorkflowRunPermit

const mocks = vi.hoisted(() => ({
  assertWithinCase: vi.fn(),
  beginWorkflowRun: vi.fn(),
  bindWorkflowRunPermitToAbortSignal: vi.fn(),
  finishWorkflowRun: vi.fn(),
  refreshCaseFiles: vi.fn(),
  ensureTimelineWorkspaceFile: vi.fn(),
  generateTimeline: vi.fn(),
  readTimelineEvents: vi.fn(),
  validateChatLlmConfig: vi.fn(),
}))

vi.mock("@/lib/ai-tools/shared/case-paths", () => ({
  assertWithinCase: mocks.assertWithinCase,
  refreshCaseFiles: mocks.refreshCaseFiles,
}))

vi.mock("@/lib/timeline-generator", () => ({
  generateTimeline: mocks.generateTimeline,
}))

vi.mock("@/lib/timeline-files", () => ({
  ensureTimelineWorkspaceFile: mocks.ensureTimelineWorkspaceFile,
  getTimelineDirectoryPath: (casePath: string) => `${casePath}/timeline`,
}))

vi.mock("@/lib/timeline-events-persistence", () => ({
  readTimelineEvents: mocks.readTimelineEvents,
}))

vi.mock("@/lib/llm-config", () => ({
  validateChatLlmConfig: mocks.validateChatLlmConfig,
}))

vi.mock("@/lib/workflow-authorization", () => ({
  beginWorkflowRun: mocks.beginWorkflowRun,
  bindWorkflowRunPermitToAbortSignal: mocks.bindWorkflowRunPermitToAbortSignal,
  finishWorkflowRun: mocks.finishWorkflowRun,
}))

import { runTimelineExtractionTask } from "@/lib/timeline-task"
import { useAppStore, type LlmConfig } from "@/stores/app-store"
import { useBackgroundTaskStore } from "@/stores/background-task-store"
import { useTimelineEventsStore } from "@/stores/timeline-events-store"
import type { TimelineGenerationProgress } from "@/lib/timeline-generator"
import type { TimelineEvent } from "@/types/timeline"

const LLM_CONFIG = {
  apiKeys: {
    openai: "test-key",
    anthropic: "",
    glm: "",
    minimax: "",
    deepseek: "",
  },
  maxInputContextTokens: 204800,
  selectedProvider: "openai",
  selectedModel: "gpt-5.6-luna",
  effortLevel: "max",
  thinkingLevel: "off",
  ocrApiUrl: "",
  ocrModel: "",
  webSearchEnabled: false,
} as LlmConfig

function createEvent(id: string): TimelineEvent {
  return {
    id,
    date: "2024-01-01",
    dateConfidence: "exact",
    event: "签订合同",
    parties: [],
    refs: ["timeline/笔录.md"],
    createdAt: "2026-05-01T00:00:00.000Z",
    updatedAt: "2026-05-01T00:00:00.000Z",
  }
}

describe("runTimelineExtractionTask", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState({
      currentCase: {
        name: "demo",
        path: "/cases/demo",
        createdAt: "2026-05-01T00:00:00.000Z",
      },
      llmConfig: LLM_CONFIG,
    })
    useBackgroundTaskStore.setState({ tasks: [] })
    useTimelineEventsStore.setState({
      casePath: null,
      events: [],
      previewFile: null,
      loading: false,
      saving: false,
    })
    mocks.assertWithinCase.mockResolvedValue("/cases/demo/materials/笔录.md")
    mocks.beginWorkflowRun.mockReturnValue(TEST_PERMIT)
    mocks.bindWorkflowRunPermitToAbortSignal.mockReturnValue(vi.fn())
    mocks.refreshCaseFiles.mockResolvedValue(undefined)
    mocks.ensureTimelineWorkspaceFile.mockResolvedValue({
      absolutePath: "/cases/demo/timeline/笔录.md",
      relativePath: "timeline/笔录.md",
      reused: false,
    })
    mocks.validateChatLlmConfig.mockReturnValue(null)
    mocks.readTimelineEvents.mockResolvedValue([createEvent("event-1")])
    mocks.generateTimeline.mockImplementation(async (params: {
      onProgress: (progress: TimelineGenerationProgress) => void
    }) => {
      params.onProgress({
        totalFiles: 1,
        processedFiles: 1,
        currentFile: "",
        extractedEvents: 1,
        status: "done",
      })
      return {
        sourceFiles: ["timeline/笔录.md"],
        extractedCount: 1,
        failedFiles: [],
      }
    })
  })

  it("wraps file scope into generateTimeline parameters and returns a snapshot", async () => {
    const result = await runTimelineExtractionTask(
      { scope: "file", path: "materials/笔录.md" },
      { casePath: "/cases/demo", llmConfig: LLM_CONFIG },
    )

    expect(result).toMatchObject({
      status: "completed",
      extractedCount: 1,
      mergedCount: 1,
      sourceFiles: ["timeline/笔录.md"],
      timeRange: { earliest: "2024-01-01", latest: "2024-01-01" },
    })
    expect(mocks.generateTimeline).toHaveBeenCalledWith(expect.objectContaining({
      casePath: "/cases/demo",
      mode: "file",
      targetFile: "/cases/demo/timeline/笔录.md",
      config: LLM_CONFIG,
      permit: TEST_PERMIT,
    }))
    expect(mocks.finishWorkflowRun).toHaveBeenCalledWith(TEST_PERMIT)
  })

  it.each([
    ["PNG", "/cases/demo/materials/照片.png", "/cases/demo/timeline/照片.png", "timeline/照片.png"],
    ["JPG", "/cases/demo/materials/照片.jpg", "/cases/demo/timeline/照片.jpg", "timeline/照片.jpg"],
    ["JPEG", "/cases/demo/materials/照片.jpeg", "/cases/demo/timeline/照片.jpeg", "timeline/照片.jpeg"],
  ])("accepts %s images for OCR timeline extraction", async (
    _format,
    sourcePath,
    absolutePath,
    relativePath,
  ) => {
    mocks.assertWithinCase.mockResolvedValueOnce(sourcePath)
    mocks.ensureTimelineWorkspaceFile.mockResolvedValueOnce({
      absolutePath,
      relativePath,
      reused: false,
    })
    mocks.generateTimeline.mockResolvedValueOnce({
      sourceFiles: [relativePath],
      extractedCount: 0,
      failedFiles: [],
    })

    const result = await runTimelineExtractionTask(
      { scope: "file", path: sourcePath },
      { casePath: "/cases/demo", llmConfig: LLM_CONFIG },
    )

    expect(result.status).toBe("completed")
    expect(mocks.generateTimeline).toHaveBeenCalledWith(expect.objectContaining({
      mode: "file",
      targetFile: absolutePath,
    }))
  })

  it("returns a clear error for unsupported file formats", async () => {
    mocks.assertWithinCase.mockResolvedValueOnce("/cases/demo/materials/动画.gif")
    const result = await runTimelineExtractionTask(
      { scope: "file", path: "materials/动画.gif" },
      { casePath: "/cases/demo", llmConfig: LLM_CONFIG },
    )

    expect(result).toMatchObject({
      status: "failed",
      error: { code: "UNSUPPORTED_SCOPE_PATH_COMBINATION" },
    })
    expect(mocks.generateTimeline).not.toHaveBeenCalled()
  })
})
