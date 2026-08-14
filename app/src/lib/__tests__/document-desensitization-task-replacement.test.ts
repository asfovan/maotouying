import { beforeEach, describe, expect, it, vi } from "vitest"
import type { DocumentDesensitizationHistoryRecord } from "@/lib/document-desensitization-history"

const mocks = vi.hoisted(() => ({
  fileExists: vi.fn(async () => true),
  listDirectory: vi.fn(async () => []),
  readFile: vi.fn(async () => "旧脱敏草稿"),
  writeFile: vi.fn(async () => {}),
  deleteFile: vi.fn(async () => {}),
  readHistory: vi.fn(),
  appendRecord: vi.fn(async () => {}),
  replaceRecord: vi.fn(async () => {}),
  extract: vi.fn(async () => ({
    organizedMarkdown: "联系电话：13800138000",
    organizedFilePath: "/cases/demo/materials/organized/doc.md",
    source: "cache-file" as const,
  })),
  assertWithinCase: vi.fn(async (path: string) => path),
}))

vi.mock("@/commands/fs", () => ({
  fileExists: mocks.fileExists,
  listDirectory: mocks.listDirectory,
  readFile: mocks.readFile,
  writeFile: mocks.writeFile,
  deleteFile: mocks.deleteFile,
}))

vi.mock("@/hooks/use-llm-config-for-ocr", () => ({
  getOcrAvailabilityFromConfig: vi.fn(() => ({ config: {} })),
}))

vi.mock("@/lib/document-extract-pipeline", () => ({
  extractAndOrganizeDocument: mocks.extract,
}))

vi.mock("@/lib/document-desensitization-history", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/document-desensitization-history")>()
  return {
    ...actual,
    readDocumentDesensitizationHistory: mocks.readHistory,
    appendDocumentDesensitizationRecord: mocks.appendRecord,
    replaceDocumentDesensitizationRecord: mocks.replaceRecord,
  }
})

vi.mock("@/lib/ai-tools/shared/case-paths", () => ({
  assertWithinCase: mocks.assertWithinCase,
}))

vi.mock("@/lib/llm-config", () => ({
  validateChatLlmConfig: vi.fn(() => null),
}))

vi.mock("@/lib/workflow-authorization", () => ({
  beginWorkflowRun: vi.fn(() => ({ id: "permit" })),
  bindWorkflowRunPermitToAbortSignal: vi.fn(() => () => {}),
  assertWorkflowRunPermit: vi.fn(() => {}),
  finishWorkflowRun: vi.fn(() => {}),
}))

import { runDocumentDesensitizationTask } from "@/lib/document-desensitization-task"
import { DEFAULT_LLM_CONFIG, useAppStore } from "@/stores/app-store"

const HISTORY_RECORD: DocumentDesensitizationHistoryRecord = {
  id: "history-1",
  sourceFilePath: "/cases/demo/materials/doc.md",
  sourceFileName: "materials/doc.md",
  outputFilePath: "/cases/demo/drafts/redacted.md",
  outputFileName: "redacted.md",
  desensitizedAt: "2024-01-01T00:00:00.000Z",
  replacementCount: 1,
  fieldCount: 1,
  customFieldCount: 0,
  config: { selectedFieldIds: ["phone_number"], customFields: [] },
  result: {
    redactedMarkdown: "旧脱敏草稿",
    replacementCount: 1,
    fields: [{ title: "电话号码", count: 1, notes: "" }],
    summary: "旧结果",
    outputPath: "/cases/demo/drafts/redacted.md",
  },
}

async function runReplacement() {
  return runDocumentDesensitizationTask(
    {
      path: HISTORY_RECORD.sourceFilePath,
      configOverride: {
        selectedFieldIds: ["phone_number"],
        fieldOverrides: {},
        customFields: [],
      },
      historyReplacement: {
        recordId: HISTORY_RECORD.id,
        outputPath: HISTORY_RECORD.outputFilePath,
      },
    },
    {
      casePath: "/cases/demo",
      llmConfig: DEFAULT_LLM_CONFIG,
    },
  )
}

describe("document desensitization history replacement", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.readHistory.mockResolvedValue({ records: [HISTORY_RECORD] })
    mocks.readFile.mockResolvedValue("旧脱敏草稿")
    mocks.writeFile.mockResolvedValue(undefined)
    mocks.replaceRecord.mockResolvedValue(undefined)
    useAppStore.setState({
      currentCase: {
        name: "demo",
        path: "/cases/demo",
        createdAt: "2024-01-01T00:00:00.000Z",
      },
      llmConfig: DEFAULT_LLM_CONFIG,
    })
  })

  it("updates the same history id and draft path after a successful rerun", async () => {
    const result = await runReplacement()

    expect(result).toMatchObject({
      status: "completed",
      historyRecordId: HISTORY_RECORD.id,
      outputPath: HISTORY_RECORD.outputFilePath,
    })
    expect(mocks.appendRecord).not.toHaveBeenCalled()
    expect(mocks.replaceRecord).toHaveBeenCalledWith(
      "/cases/demo",
      HISTORY_RECORD.id,
      expect.objectContaining({
        id: HISTORY_RECORD.id,
        outputFilePath: HISTORY_RECORD.outputFilePath,
        config: expect.objectContaining({ selectedFieldIds: ["phone_number"] }),
      }),
    )
    expect(mocks.writeFile).toHaveBeenCalledTimes(1)
  })

  it("restores the old draft when the history index update fails", async () => {
    mocks.replaceRecord.mockRejectedValueOnce(new Error("index save failed"))

    const result = await runReplacement()

    expect(result.status).toBe("failed")
    expect(result.error?.message).toContain("index save failed")
    expect(mocks.writeFile).toHaveBeenNthCalledWith(
      2,
      HISTORY_RECORD.outputFilePath,
      "旧脱敏草稿",
    )
  })

  it("does not write anything when the old draft is missing", async () => {
    mocks.readFile.mockRejectedValueOnce(new Error("draft missing"))

    const result = await runReplacement()

    expect(result.status).toBe("failed")
    expect(result.error?.message).toContain("draft missing")
    expect(mocks.writeFile).not.toHaveBeenCalled()
    expect(mocks.replaceRecord).not.toHaveBeenCalled()
  })

  it("uses the shared classifier for active OCR conflicts", async () => {
    mocks.extract.mockRejectedValueOnce(new Error(
      "INPUT_TOO_HEAVY: 当前正在执行证据册批量任务，不能重复发起 OCR。",
    ))

    const result = await runReplacement()

    expect(result.status).toBe("failed")
    expect(result.error?.code).toBe("OCR_CONFLICT")
  })
})
