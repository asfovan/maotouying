import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  getFileFingerprint: vi.fn(),
  listDirectoryEntries: vi.fn(),
  readFile: vi.fn(),
  readCaseDocumentText: vi.fn(),
  readJsonFile: vi.fn(),
  writeJsonFile: vi.fn(),
  streamChat: vi.fn(),
  validateChatLlmConfig: vi.fn(),
  assertWithinCase: vi.fn(),
  addTask: vi.fn(),
  removeTask: vi.fn(),
  updateTask: vi.fn(),
  getPdfPageCount: vi.fn(),
  readPdfPagesAsMarkdown: vi.fn(),
}))

vi.mock("@/commands/documents", () => ({
  getPdfPageCount: mocks.getPdfPageCount,
  readPdfPagesAsMarkdown: mocks.readPdfPagesAsMarkdown,
}))

vi.mock("@/commands/fs", () => ({
  getFileFingerprint: mocks.getFileFingerprint,
  listDirectoryEntries: mocks.listDirectoryEntries,
  readFile: mocks.readFile,
}))

vi.mock("@/hooks/use-llm-config-for-ocr", () => ({
  getOcrAvailabilityFromConfig: () => ({ config: undefined }),
}))

vi.mock("@/lib/ai-tools/shared/case-paths", () => ({
  assertWithinCase: mocks.assertWithinCase,
}))

vi.mock("@/lib/document-text", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/document-text")>()
  return {
    ...actual,
    readCaseDocumentText: mocks.readCaseDocumentText,
  }
})

vi.mock("@/lib/json-file-store", () => ({
  readJsonFile: mocks.readJsonFile,
  writeJsonFile: mocks.writeJsonFile,
}))

vi.mock("@/lib/llm-client", () => ({
  streamChat: mocks.streamChat,
}))

vi.mock("@/lib/llm-config", () => ({
  validateChatLlmConfig: mocks.validateChatLlmConfig,
}))

vi.mock("@/stores/app-store", () => ({
  useAppStore: {
    getState: () => ({
      llmConfig: {
        apiKeys: { openai: "test-key" },
        maxContextSize: 204800,
        selectedProvider: "openai",
        selectedModel: "test-model",
        thinkingLevel: "off",
      },
    }),
  },
}))

vi.mock("@/stores/background-task-store", () => ({
  useBackgroundTaskStore: {
    getState: () => ({
      addTask: mocks.addTask,
      removeTask: mocks.removeTask,
      updateTask: mocks.updateTask,
    }),
  },
}))

import { runBatchAnalysisTool } from "@/lib/ai-tools/run-batch-analysis"

const CASE_PATH = "/cases/demo"
const checkpoints = new Map<string, unknown>()
const fingerprintVersions = new Map<string, string>()

function fingerprint(path: string) {
  const version = fingerprintVersions.get(path) ?? "v1"
  return {
    sizeBytes: version === "v1" ? 100 : 101,
    modifiedNs: version === "v1" ? "1000" : "2000",
    sha256: (version === "v1" ? "a" : "b").repeat(64),
  }
}

function setFiles(paths: string[]): void {
  mocks.listDirectoryEntries.mockResolvedValue({
    entries: paths.map((relativePath) => ({
      name: relativePath.split("/").pop() ?? relativePath,
      path: `${CASE_PATH}/${relativePath}`,
      is_dir: false,
      size: 100,
    })),
    truncated: false,
    total: paths.length,
  })
}

function parseResult(raw: string) {
  return JSON.parse(raw) as {
    taskId: string
    status: "partial" | "completed"
    totalFiles: number
    completedFiles: number
    failedFiles: number
    skippedFiles: number
    pendingFiles: number
    processedThisRun: number
    canResume: boolean
  }
}

describe("run_batch_analysis", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    checkpoints.clear()
    fingerprintVersions.clear()
    mocks.validateChatLlmConfig.mockReturnValue(null)
    mocks.assertWithinCase.mockImplementation(async (path: string, casePath: string) => {
      if (path === ".") {
        return casePath
      }
      if (path.startsWith("/")) {
        if (path === casePath || path.startsWith(`${casePath}/`)) {
          return path
        }
        throw new Error("路径越权：只能读取当前案件目录内的文件")
      }
      return `${casePath}/${path}`
    })
    mocks.getFileFingerprint.mockImplementation(async (path: string) => fingerprint(path))
    mocks.getPdfPageCount.mockResolvedValue(25)
    mocks.readPdfPagesAsMarkdown.mockImplementation(async (
      _path: string,
      _ocrConfig: unknown,
      options: { startPage: number; endPage: number },
    ) => ({
      markdown: `## 第 ${options.startPage} 页\n\n第 ${options.startPage}-${options.endPage} 页正文`,
      usedOcr: true,
      complete: true,
      warnings: [],
    }))
    mocks.readFile.mockImplementation(async (path: string) => `正文：${path}`)
    mocks.readJsonFile.mockImplementation(async (path: string, fallback: unknown) =>
      checkpoints.has(path) ? structuredClone(checkpoints.get(path)) : fallback,
    )
    mocks.writeJsonFile.mockImplementation(async (path: string, value: unknown) => {
      checkpoints.set(path, structuredClone(value))
    })
    mocks.streamChat.mockImplementation(async (
      _config: unknown,
      _messages: unknown,
      callbacks: {
        onToken: (token: string) => void
        onDone: () => void
        onFinishReason?: (reason: "stop") => void
      },
    ) => {
      callbacks.onToken(JSON.stringify({
        summary: "已分析",
        findings: ["事实 A"],
        classifications: [],
        comparisons: [],
        limitations: [],
      }))
      callbacks.onFinishReason?.("stop")
      callbacks.onDone()
    })
  })

  it("persists a partial manifest and completes it through resume_task_id", async () => {
    setFiles(["materials/a.txt", "materials/b.txt"])

    const first = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "case",
        instruction: "逐份提取关键事实",
        max_files_per_run: 1,
      },
      { casePath: CASE_PATH },
    ))

    expect(first).toMatchObject({
      status: "partial",
      completedFiles: 1,
      failedFiles: 0,
      pendingFiles: 1,
      processedThisRun: 1,
      canResume: true,
    })

    const resumed = parseResult(await runBatchAnalysisTool.execute(
      { resume_task_id: first.taskId },
      { casePath: CASE_PATH },
    ))

    expect(resumed).toMatchObject({
      taskId: first.taskId,
      status: "completed",
      completedFiles: 2,
      failedFiles: 0,
      pendingFiles: 0,
      processedThisRun: 1,
      canResume: false,
    })
    expect(mocks.streamChat).toHaveBeenCalledTimes(3)
  })

  it("analyzes an oversized PDF by resumable page windows instead of skipping it", async () => {
    const largePdfPath = `${CASE_PATH}/materials/large.pdf`
    mocks.listDirectoryEntries.mockResolvedValue({
      entries: [{
        name: "large.pdf",
        path: largePdfPath,
        is_dir: false,
        size: 344_059_572,
      }],
      truncated: false,
      total: 1,
    })
    mocks.getFileFingerprint.mockResolvedValue({
      sizeBytes: 344_059_572,
      modifiedNs: "1000",
      sha256: "c".repeat(64),
    })

    const result = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "directory",
        path: "materials",
        instruction: "逐页归纳争议事实",
      },
      { casePath: CASE_PATH },
    ))

    expect(result.status).toBe("completed")
    expect(result.completedFiles).toBe(1)
    expect(result.skippedFiles).toBe(0)
    expect(mocks.readPdfPagesAsMarkdown).toHaveBeenCalledTimes(3)
    expect(mocks.readPdfPagesAsMarkdown).toHaveBeenNthCalledWith(
      1,
      largePdfPath,
      undefined,
      expect.objectContaining({ startPage: 1, endPage: 12 }),
    )
    expect(mocks.readPdfPagesAsMarkdown).toHaveBeenNthCalledWith(
      3,
      largePdfPath,
      undefined,
      expect.objectContaining({ startPage: 25, endPage: 25 }),
    )
  })

  it("requeues a previously completed file when its fingerprint changes", async () => {
    setFiles(["materials/a.txt", "materials/b.txt"])
    const first = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "case",
        instruction: "逐份摘要",
        max_files_per_run: 1,
      },
      { casePath: CASE_PATH },
    ))

    fingerprintVersions.set(`${CASE_PATH}/materials/a.txt`, "v2")
    const resumed = parseResult(await runBatchAnalysisTool.execute(
      {
        resume_task_id: first.taskId,
        max_files_per_run: 1,
      },
      { casePath: CASE_PATH },
    ))

    expect(resumed).toMatchObject({
      status: "partial",
      completedFiles: 1,
      pendingFiles: 1,
      processedThisRun: 1,
    })
    expect(mocks.readFile).toHaveBeenLastCalledWith(`${CASE_PATH}/materials/a.txt`)
  })

  it("keeps a resumable checkpoint and skips reduce after cancellation", async () => {
    setFiles(["materials/a.txt"])
    const controller = new AbortController()
    mocks.streamChat.mockImplementationOnce(async () => {
      controller.abort()
    })

    const result = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "case",
        instruction: "提取事实",
      },
      { casePath: CASE_PATH, signal: controller.signal },
    ))

    expect(result).toMatchObject({
      status: "partial",
      completedFiles: 0,
      failedFiles: 0,
      pendingFiles: 1,
      canResume: true,
    })
    expect(mocks.streamChat).toHaveBeenCalledTimes(1)
  })

  it("marks empty extracted text as failed instead of claiming full coverage", async () => {
    setFiles(["materials/empty.txt"])
    mocks.readFile.mockResolvedValueOnce("   ")

    const result = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "case",
        instruction: "提取事实",
      },
      { casePath: CASE_PATH },
    ))

    expect(result).toMatchObject({
      status: "partial",
      completedFiles: 0,
      failedFiles: 1,
      pendingFiles: 0,
      canResume: true,
    })
    expect(mocks.streamChat).not.toHaveBeenCalled()
  })

  it("does not count formats outside an explicit extension filter as skipped", async () => {
    setFiles(["materials/a.txt", "materials/b.pdf", "materials/c.exe"])

    const result = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "case",
        instruction: "只处理文本材料",
        extensions: ["txt"],
      },
      { casePath: CASE_PATH },
    ))

    expect(result).toMatchObject({
      status: "completed",
      totalFiles: 1,
      completedFiles: 1,
      skippedFiles: 0,
      pendingFiles: 0,
    })
  })

  it("reports a missing checkpoint separately from a damaged checkpoint", async () => {
    await expect(runBatchAnalysisTool.execute(
      { resume_task_id: "batch-missing" },
      { casePath: CASE_PATH },
    )).rejects.toMatchObject({ code: "FILE_NOT_FOUND" })

    checkpoints.set(
      `${CASE_PATH}/.zhenguo/batch-tasks/batch-damaged.json`,
      { schemaVersion: 1, taskId: "batch-damaged" },
    )

    await expect(runBatchAnalysisTool.execute(
      { resume_task_id: "batch-damaged" },
      { casePath: CASE_PATH },
    )).rejects.toMatchObject({ code: "JSON_PARSE" })
  })

  it("rejects an out-of-case absolute path injected into a checkpoint", async () => {
    setFiles(["materials/a.txt", "materials/b.txt"])
    const first = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "case",
        instruction: "逐份摘要",
        max_files_per_run: 1,
      },
      { casePath: CASE_PATH },
    ))
    const path = `${CASE_PATH}/.zhenguo/batch-tasks/${first.taskId}.json`
    const checkpoint = structuredClone(checkpoints.get(path)) as {
      files: Array<{ absolutePath: string }>
    }
    checkpoint.files[1]!.absolutePath = "/outside/secret.txt"
    checkpoints.set(path, checkpoint)

    await expect(runBatchAnalysisTool.execute(
      { resume_task_id: first.taskId },
      { casePath: CASE_PATH },
    )).rejects.toMatchObject({ code: "PATH_OUT_OF_CASE" })
  })

  it("rejects an out-of-case path returned by directory enumeration", async () => {
    mocks.listDirectoryEntries.mockResolvedValue({
      entries: [{
        name: "secret.txt",
        path: "/outside/secret.txt",
        is_dir: false,
        size: 100,
      }],
      truncated: false,
      total: 1,
    })

    await expect(runBatchAnalysisTool.execute(
      { scope: "case", instruction: "提取事实" },
      { casePath: CASE_PATH },
    )).rejects.toMatchObject({ code: "PATH_OUT_OF_CASE" })
  })

  it("keeps every persisted structured result within the 16 KB item budget", async () => {
    setFiles(["materials/a.txt"])
    const oversizedResult = {
      summary: "总".repeat(1_200),
      findings: Array.from({ length: 80 }, (_, index) => `${index}-法`.padEnd(1_200, "法")),
      classifications: Array.from({ length: 80 }, (_, index) => `${index}-类`.padEnd(1_200, "类")),
      comparisons: Array.from({ length: 80 }, (_, index) => `${index}-比`.padEnd(1_200, "比")),
      limitations: Array.from({ length: 80 }, (_, index) => `${index}-限`.padEnd(1_200, "限")),
    }
    mocks.streamChat.mockImplementation(async (
      _config: unknown,
      _messages: unknown,
      callbacks: {
        onToken: (token: string) => void
        onDone: () => void
        onFinishReason?: (reason: "stop") => void
      },
    ) => {
      callbacks.onToken(JSON.stringify(oversizedResult))
      callbacks.onFinishReason?.("stop")
      callbacks.onDone()
    })

    const result = parseResult(await runBatchAnalysisTool.execute(
      { scope: "case", instruction: "提取全部结构化要点" },
      { casePath: CASE_PATH },
    ))
    const checkpoint = checkpoints.get(
      `${CASE_PATH}/.zhenguo/batch-tasks/${result.taskId}.json`,
    ) as {
      files: Array<{ result?: unknown }>
      finalResult?: unknown
    }
    const byteLength = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

    expect(byteLength(checkpoint.files[0]!.result)).toBeLessThanOrEqual(16 * 1024)
    expect(byteLength(checkpoint.finalResult)).toBeLessThanOrEqual(16 * 1024)
  })
})
