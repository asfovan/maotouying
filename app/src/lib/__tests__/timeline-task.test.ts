import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  canonicalizePath: vi.fn(),
  generateTimeline: vi.fn(),
  listDirectory: vi.fn(),
  readTimelineEvents: vi.fn(),
  validateChatLlmConfig: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  canonicalizePath: mocks.canonicalizePath,
  listDirectory: mocks.listDirectory,
}))

vi.mock("@/lib/timeline-generator", () => ({
  TIMELINE_SUPPORTED_EXTENSIONS: new Set(["pdf", "docx", "xlsx", "txt", "md"]),
  generateTimeline: mocks.generateTimeline,
}))

vi.mock("@/lib/timeline-events-persistence", () => ({
  readTimelineEvents: mocks.readTimelineEvents,
}))

vi.mock("@/lib/llm-config", () => ({
  validateChatLlmConfig: mocks.validateChatLlmConfig,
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
  maxContextSize: 204800,
  selectedProvider: "openai",
  selectedModel: "gpt-5.5",
  thinkingLevel: "off",
  ocrApiUrl: "",
  ocrApiKey: "",
  ocrModel: "",
} as LlmConfig

function createEvent(id: string): TimelineEvent {
  return {
    id,
    date: "2024-01-01",
    dateConfidence: "exact",
    event: "签订合同",
    parties: [],
    refs: ["materials/笔录.md"],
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
    mocks.canonicalizePath.mockImplementation(async (path: string) => path)
    mocks.validateChatLlmConfig.mockReturnValue(null)
    mocks.readTimelineEvents
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([createEvent("event-1")])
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
      sourceFiles: ["materials/笔录.md"],
      timeRange: { earliest: "2024-01-01", latest: "2024-01-01" },
    })
    expect(mocks.generateTimeline).toHaveBeenCalledWith(expect.objectContaining({
      casePath: "/cases/demo",
      targetDirectory: "/cases/demo/materials",
      targetFile: "/cases/demo/materials/笔录.md",
      config: LLM_CONFIG,
    }))
  })

  it("returns a clear error for unsupported file formats", async () => {
    const result = await runTimelineExtractionTask(
      { scope: "file", path: "materials/照片.png" },
      { casePath: "/cases/demo", llmConfig: LLM_CONFIG },
    )

    expect(result).toMatchObject({
      status: "failed",
      error: { code: "UNSUPPORTED_SCOPE_PATH_COMBINATION" },
    })
    expect(mocks.generateTimeline).not.toHaveBeenCalled()
  })
})
