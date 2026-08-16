import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ToolOutcomeDiagnostics } from "@/lib/ai-tool-outcome"

const mocks = vi.hoisted(() => ({
  getFileFingerprint: vi.fn(),
  listDirectoryEntries: vi.fn(),
  readFile: vi.fn(),
  readTextFileRange: vi.fn(),
  searchInDirectory: vi.fn(),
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
  getOcrAvailabilityFromConfig: vi.fn(),
}))

vi.mock("@/commands/documents", () => ({
  getPdfPageCount: mocks.getPdfPageCount,
  readPdfPagesAsMarkdown: mocks.readPdfPagesAsMarkdown,
}))

vi.mock("@/commands/fs", () => ({
  getFileFingerprint: mocks.getFileFingerprint,
  listDirectoryEntries: mocks.listDirectoryEntries,
  readFile: mocks.readFile,
  readTextFileRange: mocks.readTextFileRange,
  searchInDirectory: mocks.searchInDirectory,
}))

vi.mock("@/hooks/use-llm-config-for-ocr", () => ({
  getOcrAvailabilityFromConfig: mocks.getOcrAvailabilityFromConfig,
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

import {
  captureResumeSnapshot,
  describeResumeProgress,
  runBatchAnalysisTool,
} from "@/lib/ai-tools/run-batch-analysis"
import { createAppError } from "@/lib/app-error"
import { fingerprintFolderWorkload } from "@/lib/folder-skill-plan"
import type {
  FolderSkillExecutionPlan,
  FolderSkillWorkload,
} from "@/lib/folder-skill-types"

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
      modified_ns: "1000",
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
    autoResumed?: boolean
    diagnostics?: ToolOutcomeDiagnostics
    folderSkill?: {
      coverage: {
        mode: "comprehensive" | "retrieval"
        label: string
        status: string
        total: number
        completed: number
        failed: number
        skipped: number
        pending: number
        completeCoverage: boolean
      }
      plan: FolderSkillExecutionPlan
      continuation?: {
        taskId: string
        plan: FolderSkillExecutionPlan
      }
    }
  }
}

function createFolderPlan(
  relativePaths: string[],
  strategy: "comprehensive" | "retrieval" = "comprehensive",
): FolderSkillExecutionPlan {
  const files = relativePaths.map((relativePath) => ({
    path: `${CASE_PATH}/${relativePath}`,
    relativePath,
    sizeBytes: 100,
    modifiedNs: "1000",
    extension: relativePath.split(".").pop()?.toLowerCase() ?? "",
    supported: true,
    pdfPages: 0,
  }))
  const workload: FolderSkillWorkload = {
    totalFiles: files.length,
    supportedFiles: files.length,
    unsupportedFiles: 0,
    unreadableFiles: 0,
    totalBytes: files.length * 100,
    pdfFiles: 0,
    pdfTotalPages: 0,
    unknownSizeFiles: 0,
    unknownModifiedFiles: 0,
    unknownPdfPageFiles: 0,
    scanIssueCount: 0,
    files,
    scanIssues: [],
  }
  return {
    planId: `folder-plan-${strategy}-${relativePaths.length}`,
    casePath: CASE_PATH,
    targetDirectory: `${CASE_PATH}/materials`,
    instruction: strategy === "comprehensive" ? "逐份摘要全部材料" : "查找付款材料",
    strategy,
    strategyReason: strategy === "comprehensive" ? "明确要求全部材料。" : "只关注付款。",
    searchTerms: strategy === "retrieval" ? ["付款"] : [],
    workload,
    directoryFingerprint: fingerprintFolderWorkload(workload),
    batchSize: 20,
    estimatedBatchCount: Math.max(1, Math.ceil(files.length / 20)),
    requiresConfirmation: files.length > 20,
    confirmationReasons: files.length > 20 ? ["文件数超过 20 个"] : [],
    userConfirmedSkipped: true,
    createdAt: "2026-07-21T00:00:00.000Z",
  }
}

describe("run_batch_analysis", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    checkpoints.clear()
    fingerprintVersions.clear()
    mocks.listDirectoryEntries.mockImplementation(async (path: string) => {
      if (path === `${CASE_PATH}/.zhenguo/batch-tasks`) {
        const entries = [...checkpoints.keys()]
          .filter((checkpointPath) => checkpointPath.endsWith(".json"))
          .map((checkpointPath) => ({
            name: checkpointPath.split("/").pop() ?? checkpointPath,
            path: checkpointPath,
            is_dir: false,
          }))
        return { entries, truncated: false, total: entries.length }
      }
      return { entries: [], truncated: false, total: 0 }
    })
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
    mocks.getOcrAvailabilityFromConfig.mockReturnValue({ config: undefined })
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
    mocks.readCaseDocumentText.mockResolvedValue({
      text: "统一文档正文",
      source: "native",
    })
    mocks.readTextFileRange.mockImplementation(async (
      _path: string,
      offset: number,
    ) => ({
      text: `范围正文 ${offset}`,
      totalBytes: 34 * 1024 * 1024,
      nextOffset: Math.min(34 * 1024 * 1024, offset + 17 * 1024 * 1024),
    }))
    mocks.searchInDirectory.mockResolvedValue({
      matches: [],
      truncated: false,
      total: 0,
      scanned_files: 0,
      skipped_files: [],
    })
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

  it("binds a referenced file resume to the checkpoint scope and path", async () => {
    const filePath = `${CASE_PATH}/materials/1388.pdf`
    mocks.getPdfPageCount.mockResolvedValue(27)
    mocks.getFileFingerprint.mockResolvedValue({
      sizeBytes: 2 * 1024 * 1024,
      modifiedNs: "1000",
      sha256: "7".repeat(64),
    })
    let failFirstWindow = true
    mocks.streamChat.mockImplementation(async (
      _config: unknown,
      messages: unknown,
      callbacks: {
        onToken: (token: string) => void
        onDone: () => void
        onFinishReason?: (reason: "stop") => void
      },
    ) => {
      if (failFirstWindow && JSON.stringify(messages).includes("#pages=1-12")) {
        failFirstWindow = false
        throw new Error("window interrupted")
      }
      callbacks.onToken(JSON.stringify({
        summary: "已分析",
        findings: [],
        classifications: [],
        comparisons: [],
        limitations: [],
      }))
      callbacks.onFinishReason?.("stop")
      callbacks.onDone()
    })

    const first = parseResult(await runBatchAnalysisTool.execute(
      { scope: "file", path: filePath, instruction: "总结全文" },
      {
        casePath: CASE_PATH,
        mentionedFiles: [{ path: filePath, kind: "file" }],
      },
    ))
    expect(first).toMatchObject({ status: "partial", canResume: true })

    const resumed = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "file",
        path: filePath,
        instruction: "总结全文",
        resume_task_id: first.taskId,
      },
      {
        casePath: CASE_PATH,
        mentionedFiles: [{ path: filePath, kind: "file" }],
      },
    ))
    expect(resumed).toMatchObject({
      taskId: first.taskId,
      status: "completed",
      diagnostics: { resumedTaskId: first.taskId },
    })

    await expect(runBatchAnalysisTool.execute(
      {
        scope: "file",
        path: `${CASE_PATH}/materials/other.pdf`,
        resume_task_id: first.taskId,
      },
      { casePath: CASE_PATH },
    )).rejects.toMatchObject({ code: "PERMISSION_DENIED" })
  })

  it("fully analyzes a single referenced file without directory listing or run character caps", async () => {
    const filePath = `${CASE_PATH}/materials/long.txt`
    mocks.readFile.mockResolvedValueOnce(`起点${"字".repeat(610_000)}终点`)

    const result = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "file",
        path: filePath,
        instruction: "完整总结文件",
        max_files_per_run: 1,
      },
      { casePath: CASE_PATH },
    ))

    expect(result).toMatchObject({
      status: "completed",
      totalFiles: 1,
      completedFiles: 1,
      pendingFiles: 0,
      canResume: false,
    })
    expect(mocks.listDirectoryEntries).toHaveBeenCalledWith(
      `${CASE_PATH}/.zhenguo/batch-tasks`,
      { recursive: false, maxEntries: 5_000 },
    )
    expect(mocks.readFile).toHaveBeenCalledWith(filePath)
    expect(mocks.streamChat.mock.calls.length).toBeGreaterThan(50)
  })

  it("automatically completes a 30-file folder skill as 20 plus 10 without truncation", async () => {
    const paths = Array.from({ length: 30 }, (_, index) => `materials/file-${index + 1}.txt`)
    setFiles(paths)
    const plan = createFolderPlan(paths)

    const result = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "directory",
        path: plan.targetDirectory,
        instruction: "模型不得改写计划任务",
        folder_plan_id: plan.planId,
        max_files_per_run: 1,
      },
      { casePath: CASE_PATH, folderSkillPlan: plan },
    ))

    expect(result).toMatchObject({
      status: "completed",
      totalFiles: 30,
      completedFiles: 30,
      failedFiles: 0,
      skippedFiles: 0,
      pendingFiles: 0,
      processedThisRun: 30,
      canResume: false,
      folderSkill: {
        coverage: {
          mode: "comprehensive",
          total: 30,
          completed: 30,
          failed: 0,
          skipped: 0,
          pending: 0,
          completeCoverage: true,
        },
      },
    })
    expect(mocks.readFile).toHaveBeenCalledTimes(30)
  })

  it("processes JPG files through the shared OCR document reader", async () => {
    const paths = ["materials/scan.jpg"]
    setFiles(paths)
    const plan = createFolderPlan(paths)
    mocks.readCaseDocumentText.mockResolvedValue({
      text: "OCR 提取的图片正文",
      source: "ocr",
    })

    const result = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "directory",
        path: plan.targetDirectory,
        folder_plan_id: plan.planId,
      },
      { casePath: CASE_PATH, folderSkillPlan: plan },
    ))

    expect(result).toMatchObject({
      status: "completed",
      completedFiles: 1,
      failedFiles: 0,
      skippedFiles: 0,
    })
    expect(mocks.readCaseDocumentText).toHaveBeenCalledWith(expect.objectContaining({
      casePath: CASE_PATH,
      absoluteFilePath: `${CASE_PATH}/materials/scan.jpg`,
      owner: "assistant",
    }))
    expect(mocks.readFile).not.toHaveBeenCalled()
  })

  it("reports non-zero OCR, chunk, reduce, and completion progress for a file task", async () => {
    const filePath = `${CASE_PATH}/materials/scan.jpg`
    const progress: Array<{
      message: string
      progressRatio?: number
      status?: "running" | "done" | "partial" | "cancelled" | "error"
    }> = []
    mocks.readCaseDocumentText.mockImplementation(async (options: {
      onProgress?: (progress: { requestId: string; stage: string; message: string }) => void
    }) => {
      options.onProgress?.({
        requestId: "ocr-1",
        stage: "ocr-request",
        message: "文件已提交，正在等待百度 OCR 返回结果...",
      })
      return {
        text: "OCR 提取的图片正文",
        source: "ocr",
      }
    })

    const result = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "file",
        path: filePath,
        instruction: "完整梳理材料",
      },
      {
        casePath: CASE_PATH,
        onProgress: (update) => progress.push(
          typeof update === "string" ? { message: update } : update,
        ),
      },
    ))

    expect(result.status).toBe("completed")
    expect(progress[0]?.progressRatio).toBeGreaterThan(0)
    expect(progress.some((update) => update.message.includes("等待百度 OCR"))).toBe(true)
    expect(progress.some((update) => update.message.includes("已划分为 1 个文本块"))).toBe(true)
    expect(progress.some((update) => update.message.includes("正在生成综合结果"))).toBe(true)
    expect(progress.at(-1)).toMatchObject({
      message: "批量材料分析已完成",
      progressRatio: 1,
      status: "done",
    })
    const ratios = progress
      .map((update) => update.progressRatio)
      .filter((ratio): ratio is number => typeof ratio === "number")
    expect(ratios.every((ratio, index) => index === 0 || ratio >= ratios[index - 1]!)).toBe(true)
    expect(mocks.streamChat).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Array),
      expect.any(Object),
      expect.objectContaining({ reasoningMode: "disabled" }),
    )
    expect(mocks.streamChat).toHaveBeenCalledTimes(1)
  })

  it("emits a heartbeat while an upstream model request is still pending", async () => {
    vi.useFakeTimers()
    try {
      const filePath = `${CASE_PATH}/materials/waiting.txt`
      const progress: Array<{ message: string; progressRatio?: number }> = []
      let releaseFirstRequest: (() => void) | undefined
      mocks.readFile.mockResolvedValueOnce("等待分析的正文")
      mocks.streamChat.mockImplementationOnce(async (
        _config: unknown,
        _messages: unknown,
        callbacks: {
          onToken: (token: string) => void
          onDone: () => void
          onFinishReason?: (reason: "stop") => void
        },
      ) => new Promise<void>((resolve) => {
        releaseFirstRequest = () => {
          callbacks.onToken(JSON.stringify({
            summary: "已分析",
            findings: [],
            classifications: [],
            comparisons: [],
            limitations: [],
          }))
          callbacks.onFinishReason?.("stop")
          callbacks.onDone()
          resolve()
        }
      }))

      const task = runBatchAnalysisTool.execute(
        { scope: "file", path: filePath, instruction: "完整分析" },
        {
          casePath: CASE_PATH,
          onProgress: (update) => progress.push(
            typeof update === "string" ? { message: update } : update,
          ),
        },
      )
      for (let index = 0; index < 10 && !releaseFirstRequest; index += 1) {
        await vi.advanceTimersByTimeAsync(0)
      }
      expect(releaseFirstRequest).toBeDefined()

      await vi.advanceTimersByTimeAsync(30_000)
      expect(progress.some((update) => update.message.includes("本阶段已用时"))).toBe(true)

      releaseFirstRequest?.()
      await task
    } finally {
      vi.useRealTimers()
    }
  })

  it("reports a JPG OCR error as failed instead of unsupported or skipped", async () => {
    const paths = ["materials/scan.jpg"]
    setFiles(paths)
    const plan = createFolderPlan(paths)
    mocks.readCaseDocumentText.mockRejectedValue(new Error("OCR 请求失败"))

    const result = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "directory",
        path: plan.targetDirectory,
        folder_plan_id: plan.planId,
      },
      { casePath: CASE_PATH, folderSkillPlan: plan },
    ))

    expect(result).toMatchObject({
      status: "partial",
      completedFiles: 0,
      failedFiles: 1,
      skippedFiles: 0,
      pendingFiles: 0,
      folderSkill: {
        coverage: {
          failed: 1,
          skipped: 0,
          completeCoverage: false,
        },
      },
    })
  })

  it("keeps files pending and aborts the batch when membership is required", async () => {
    const paths = ["materials/a.txt"]
    setFiles(paths)
    const plan = createFolderPlan(paths)
    mocks.streamChat.mockRejectedValue(
      createAppError("MEMBERSHIP_REQUIRED", "当前账号尚未开通猫头鹰会员。"),
    )

    await expect(runBatchAnalysisTool.execute(
      {
        scope: "directory",
        path: plan.targetDirectory,
        folder_plan_id: plan.planId,
      },
      { casePath: CASE_PATH, folderSkillPlan: plan },
    )).rejects.toMatchObject({ code: "MEMBERSHIP_REQUIRED" })

    const checkpoint = [...checkpoints.values()][0] as {
      status: string
      files: Array<{ status: string; error?: string }>
    }
    expect(checkpoint.status).toBe("partial")
    expect(checkpoint.files).toEqual([
      expect.objectContaining({ status: "pending" }),
    ])
    expect(checkpoint.files[0]?.error).toBeUndefined()
  })

  it("reads only retrieval hits and labels the result as non-comprehensive", async () => {
    const paths = [
      "materials/付款申请.txt",
      "materials/收款确认.txt",
      "materials/合同.txt",
      "materials/证人笔录.txt",
      "materials/时间线.txt",
    ]
    setFiles(paths)
    const plan = createFolderPlan(paths, "retrieval")
    mocks.searchInDirectory.mockResolvedValue({
      matches: [
        { file: `${CASE_PATH}/materials/付款申请.txt`, line: 1, text: "付款" },
        { file: `${CASE_PATH}/materials/收款确认.txt`, line: 1, text: "付款" },
      ],
      truncated: false,
      total: 2,
      scanned_files: 5,
      skipped_files: [],
    })

    const result = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "directory",
        path: plan.targetDirectory,
        folder_plan_id: plan.planId,
      },
      { casePath: CASE_PATH, folderSkillPlan: plan },
    ))

    expect(result.folderSkill?.coverage).toMatchObject({
      mode: "retrieval",
      label: "相关材料分析",
      total: 5,
      completed: 2,
      skipped: 3,
      pending: 0,
      completeCoverage: false,
    })
    expect(mocks.readFile).toHaveBeenCalledTimes(2)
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
    expect(mocks.readPdfPagesAsMarkdown).toHaveBeenCalledTimes(4)
    expect(mocks.readPdfPagesAsMarkdown).toHaveBeenNthCalledWith(
      1,
      largePdfPath,
      undefined,
      expect.objectContaining({ startPage: 1, endPage: 25, completeness: "required" }),
    )
    expect(mocks.readPdfPagesAsMarkdown).toHaveBeenNthCalledWith(
      2,
      largePdfPath,
      undefined,
      expect.objectContaining({ startPage: 1, endPage: 12, completeness: "required" }),
    )
    expect(mocks.readPdfPagesAsMarkdown).toHaveBeenNthCalledWith(
      4,
      largePdfPath,
      undefined,
      expect.objectContaining({ startPage: 25, endPage: 25, completeness: "required" }),
    )
  })

  it("reprocesses only PDF results when resuming a legacy page-read checkpoint", async () => {
    const pdfPath = `${CASE_PATH}/materials/legacy.pdf`
    setFiles(["materials/legacy.pdf", "materials/keep.txt"])

    const first = parseResult(await runBatchAnalysisTool.execute(
      { scope: "case", instruction: "完整分析全部材料" },
      { casePath: CASE_PATH },
    ))
    expect(first.status).toBe("completed")

    const checkpointEntry = [...checkpoints.entries()].find(([, value]) => (
      (value as { taskId?: string }).taskId === first.taskId
    ))
    expect(checkpointEntry).toBeDefined()
    const [checkpointPath, storedCheckpoint] = checkpointEntry!
    const legacyCheckpoint = structuredClone(storedCheckpoint) as {
      pdfReadContractVersion?: string
    }
    delete legacyCheckpoint.pdfReadContractVersion
    checkpoints.set(checkpointPath, legacyCheckpoint)

    mocks.readPdfPagesAsMarkdown.mockClear()
    mocks.readFile.mockClear()
    mocks.readCaseDocumentText.mockClear()

    const resumed = parseResult(await runBatchAnalysisTool.execute(
      { resume_task_id: first.taskId },
      { casePath: CASE_PATH },
    ))

    expect(resumed).toMatchObject({ status: "completed", processedThisRun: 1 })
    expect(mocks.readPdfPagesAsMarkdown).toHaveBeenCalledTimes(4)
    expect(mocks.readPdfPagesAsMarkdown).toHaveBeenCalledWith(
      pdfPath,
      undefined,
      expect.objectContaining({ completeness: "required" }),
    )
    expect(mocks.readFile).not.toHaveBeenCalled()
    expect(mocks.readCaseDocumentText).not.toHaveBeenCalled()
    const migratedCheckpoint = checkpoints.get(checkpointPath) as {
      pdfReadContractVersion?: string
    }
    expect(migratedCheckpoint.pdfReadContractVersion).toBe("maotouying-pdf-boundary-2")
  })

  it("uses resumable page windows for a many-page PDF even when it is smaller than 32 MB", async () => {
    const pdfPath = `${CASE_PATH}/materials/scanned-25-pages.pdf`
    const progress: Array<{ message: string; progressRatio?: number }> = []
    mocks.getFileFingerprint.mockResolvedValue({
      sizeBytes: 2 * 1024 * 1024,
      modifiedNs: "1000",
      sha256: "f".repeat(64),
    })
    mocks.getPdfPageCount.mockResolvedValue(25)
    mocks.readPdfPagesAsMarkdown.mockImplementation(async (
      _path: string,
      _ocrConfig: unknown,
      options: {
        startPage: number
        endPage: number
        onProgress?: (progress: { requestId: string; stage: string; message: string }) => void
      },
    ) => {
      options.onProgress?.({
        requestId: `pages-${options.startPage}`,
        stage: "ocr-request",
        message: "正在等待百度 OCR 返回结果...",
      })
      return {
        markdown: `第 ${options.startPage}-${options.endPage} 页正文`,
        usedOcr: true,
        complete: true,
        warnings: [],
        diagnostics: {
          requestedPages: options.endPage - options.startPage + 1,
          checkpointHitPages: options.startPage === 1 && options.endPage === 25
            ? 0
            : options.endPage - options.startPage + 1,
          nativePagesExtracted: 0,
          ocrBatchTasks: options.startPage === 1 && options.endPage === 25 ? 1 : 0,
          ocrPagesPersisted: options.startPage === 1 && options.endPage === 25 ? 25 : 0,
          multiPageBoundaryCompleteBatches: options.startPage === 1 && options.endPage === 25 ? 1 : 0,
          multiPageBoundaryIncompleteBatches: 0,
          singlePageRetryAttempts: 0,
          singlePageRetrySuccesses: 0,
          elapsedMs: 1,
        },
      }
    })

    const result = parseResult(await runBatchAnalysisTool.execute(
      { scope: "file", path: pdfPath, instruction: "梳理完整时间线" },
      {
        casePath: CASE_PATH,
        onProgress: (update) => progress.push(
          typeof update === "string" ? { message: update } : update,
        ),
      },
    ))

    expect(result.status).toBe("completed")
    expect(result.diagnostics).toMatchObject({
      requestedPages: 25,
      checkpointHitPages: 0,
      ocrBatchTasks: 1,
      ocrPagesPersisted: 25,
      boundaryCompleteBatches: 1,
      singlePageRetryAttempts: 0,
      resultTruncated: false,
    })
    expect(mocks.readPdfPagesAsMarkdown).toHaveBeenCalledTimes(4)
    expect(mocks.readCaseDocumentText).not.toHaveBeenCalled()
    expect(progress.some((update) =>
      update.message.includes("全文 checkpoint")
      && update.message.includes("等待百度 OCR")
    )).toBe(true)
    expect(progress.some((update) =>
      update.message.includes("页级 checkpoint 已就绪 25/25 页")
      && update.message.includes("本次缓存命中 0/25 页")
      && update.message.includes("OCR 批次 1")
      && update.message.includes("开始最多 3 窗并行分析")
    )).toBe(true)
  })

  it("persists missing-page OCR diagnostics before failing a PDF window", async () => {
    const pdfPath = `${CASE_PATH}/materials/partial-25-pages.pdf`
    mocks.getFileFingerprint.mockResolvedValue({
      sizeBytes: 2 * 1024 * 1024,
      modifiedNs: "1000",
      sha256: "f".repeat(64),
    })
    mocks.getPdfPageCount.mockResolvedValue(25)
    mocks.getOcrAvailabilityFromConfig.mockReturnValue({
      config: {
        engine: "glm",
        apiUrl: "https://example.com/ocr",
        apiKey: "key",
        model: "glm-ocr",
      },
    })
    mocks.readPdfPagesAsMarkdown.mockResolvedValue({
      markdown: "## 第 1 页\n\n正文",
      usedOcr: true,
      complete: false,
      warnings: ["OCR 批次未返回第 5 页的稳定页边界"],
      missingPages: [5],
      checkpointHitPages: [1, 2, 3, 4],
      ocrBackends: ["glm:glm-ocr"],
      diagnostics: {
        requestedPages: 25,
        checkpointHitPages: 4,
        nativePagesExtracted: 0,
        ocrBatchTasks: 1,
        ocrPagesPersisted: 20,
        multiPageBoundaryCompleteBatches: 0,
        multiPageBoundaryIncompleteBatches: 1,
        singlePageRetryAttempts: 1,
        singlePageRetrySuccesses: 0,
        elapsedMs: 1,
      },
    })

    let outcome: unknown
    const result = parseResult(await runBatchAnalysisTool.execute(
      { scope: "file", path: pdfPath, instruction: "梳理完整时间线" },
      { casePath: CASE_PATH, setOutcome: (nextOutcome) => { outcome = nextOutcome } },
    ))

    expect(result).toMatchObject({ status: "partial", failedFiles: 1, completedFiles: 0 })
    expect(mocks.streamChat).not.toHaveBeenCalled()
    const checkpoint = [...checkpoints.values()].find((value) => (
      (value as { taskId?: string }).taskId === result.taskId
    )) as {
      files: Array<{
        pdfPageAnalysis?: {
          preparation?: Record<string, unknown>
          lastReadFailure?: Record<string, unknown>
        }
      }>
    }
    expect(checkpoint.files[0]?.pdfPageAnalysis?.preparation).toMatchObject({
      startPage: 1,
      endPage: 25,
      complete: false,
      diagnostics: {
        requestedPages: 25,
        checkpointHitPages: 4,
        multiPageBoundaryIncompleteBatches: 1,
        singlePageRetryAttempts: 1,
      },
    })
    expect(checkpoint.files[0]?.pdfPageAnalysis?.lastReadFailure).toMatchObject({
      startPage: 1,
      endPage: 25,
      missingPages: [5],
      warnings: ["OCR 批次未返回第 5 页的稳定页边界"],
      checkpointHitPages: [1, 2, 3, 4],
      ocrBackends: ["glm:glm-ocr"],
      hint: expect.stringContaining("复用已写入的页级 checkpoint"),
    })
    expect(outcome).toMatchObject({
      status: "partial",
      recoveryAction: "preprocess_then_resume",
      failureKind: "ocr_incomplete",
      scope: "file",
      taskId: result.taskId,
      path: pdfPath,
      totalPages: 25,
      completedPages: 24,
      coveredPageRanges: [
        { startPage: 1, endPage: 4 },
        { startPage: 6, endPage: 25 },
      ],
      missingPages: [5],
      failedFiles: 1,
      canResume: true,
      diagnostics: {
        requestedPages: 25,
        checkpointHitPages: 4,
        ocrBatchTasks: 1,
        ocrPagesPersisted: 20,
        boundaryIncompleteBatches: 1,
        singlePageRetryAttempts: 1,
        singlePageRetrySuccesses: 0,
      },
    })
  })

  it("caps all long-document model calls at three concurrent requests", async () => {
    setFiles([
      "materials/concurrent-a.txt",
      "materials/concurrent-b.txt",
    ])
    mocks.readFile.mockResolvedValue("正文".repeat(15_000))
    let active = 0
    let maxActive = 0
    mocks.streamChat.mockImplementation(async (
      _config: unknown,
      _messages: unknown,
      callbacks: {
        onToken: (token: string) => void
        onDone: () => void
        onFinishReason?: (reason: "stop") => void
      },
    ) => {
      active += 1
      maxActive = Math.max(maxActive, active)
      await new Promise((resolve) => globalThis.setTimeout(resolve, 2))
      callbacks.onToken(JSON.stringify({
        summary: "已分析",
        findings: [],
        classifications: [],
        comparisons: [],
        limitations: [],
      }))
      callbacks.onFinishReason?.("stop")
      callbacks.onDone()
      active -= 1
    })

    const result = parseResult(await runBatchAnalysisTool.execute(
      { scope: "case", instruction: "完整分析全部文件" },
      { casePath: CASE_PATH },
    ))

    expect(result.status).toBe("completed")
    expect(result.completedFiles).toBe(2)
    expect(maxActive).toBe(3)
  })

  it("runs cached PDF page windows with a peak concurrency of three", async () => {
    const pdfPath = `${CASE_PATH}/materials/concurrent-49-pages.pdf`
    mocks.getPdfPageCount.mockResolvedValue(49)
    mocks.getFileFingerprint.mockResolvedValue({
      sizeBytes: 4 * 1024 * 1024,
      modifiedNs: "1000",
      sha256: "9".repeat(64),
    })
    let active = 0
    let maxActive = 0
    mocks.streamChat.mockImplementation(async (
      _config: unknown,
      _messages: unknown,
      callbacks: {
        onToken: (token: string) => void
        onDone: () => void
        onFinishReason?: (reason: "stop") => void
      },
    ) => {
      active += 1
      maxActive = Math.max(maxActive, active)
      await new Promise((resolve) => globalThis.setTimeout(resolve, 5))
      callbacks.onToken(JSON.stringify({
        summary: "已分析",
        findings: [],
        classifications: [],
        comparisons: [],
        limitations: [],
      }))
      callbacks.onFinishReason?.("stop")
      callbacks.onDone()
      active -= 1
    })

    const result = parseResult(await runBatchAnalysisTool.execute(
      { scope: "file", path: pdfPath, instruction: "完整总结全部页面" },
      { casePath: CASE_PATH },
    ))

    expect(result.status).toBe("completed")
    expect(maxActive).toBe(3)
    expect(result.diagnostics).toMatchObject({ pdfWindowMaxConcurrency: 3 })
  })

  it("auto-resumes the same partial PDF task and skips windows already saved out of order", async () => {
    const pdfPath = `${CASE_PATH}/materials/resumable-37-pages.pdf`
    mocks.getPdfPageCount.mockResolvedValue(37)
    mocks.getFileFingerprint.mockResolvedValue({
      sizeBytes: 4 * 1024 * 1024,
      modifiedNs: "1000",
      sha256: "8".repeat(64),
    })
    mocks.readPdfPagesAsMarkdown.mockImplementation(async (
      _path: string,
      _ocrConfig: unknown,
      options: { startPage: number; endPage: number },
    ) => {
      const requestedPages = options.endPage - options.startPage + 1
      return {
        markdown: `## 第 ${options.startPage} 页\n\n第 ${options.startPage}-${options.endPage} 页正文`,
        usedOcr: true,
        complete: true,
        warnings: [],
        diagnostics: {
          requestedPages,
          checkpointHitPages: requestedPages,
          nativePagesExtracted: 0,
          ocrBatchTasks: 0,
          ocrPagesPersisted: 0,
          multiPageBoundaryCompleteBatches: 0,
          multiPageBoundaryIncompleteBatches: 0,
          singlePageRetryAttempts: 0,
          singlePageRetrySuccesses: 0,
          elapsedMs: 1,
        },
      }
    })
    let failMiddleWindow = true
    mocks.streamChat.mockImplementation(async (
      _config: unknown,
      messages: unknown,
      callbacks: {
        onToken: (token: string) => void
        onDone: () => void
        onFinishReason?: (reason: "stop") => void
      },
    ) => {
      const serialized = JSON.stringify(messages)
      if (failMiddleWindow && serialized.includes("#pages=13-24")) {
        await new Promise((resolve) => globalThis.setTimeout(resolve, 30))
        throw new Error("window analysis failed")
      }
      await new Promise((resolve) => globalThis.setTimeout(resolve, 1))
      callbacks.onToken(JSON.stringify({
        summary: "已分析",
        findings: [],
        classifications: [],
        comparisons: [],
        limitations: [],
      }))
      callbacks.onFinishReason?.("stop")
      callbacks.onDone()
    })

    const first = parseResult(await runBatchAnalysisTool.execute(
      { scope: "file", path: pdfPath, instruction: "完整总结全部页面" },
      { casePath: CASE_PATH },
    ))
    expect(first).toMatchObject({ status: "partial", failedFiles: 1, canResume: true })
    const firstCheckpointPath = `${CASE_PATH}/.zhenguo/batch-tasks/${first.taskId}.json`
    const partialCheckpoint = checkpoints.get(firstCheckpointPath) as {
      files: Array<{
        pdfPageAnalysis?: {
          nextPage: number
          windows: Array<{ startPage: number; endPage: number }>
        }
      }>
    }
    expect(partialCheckpoint.files[0]?.pdfPageAnalysis).toMatchObject({ nextPage: 13 })
    expect(partialCheckpoint.files[0]?.pdfPageAnalysis?.windows.map((window) => window.startPage))
      .toEqual([1, 25, 37])

    failMiddleWindow = false
    const forced = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "file",
        path: pdfPath,
        instruction: "完整总结全部页面",
        force_new: true,
      },
      { casePath: CASE_PATH },
    ))
    expect(forced).toMatchObject({ autoResumed: false, status: "completed" })
    expect(forced.taskId).not.toBe(first.taskId)

    mocks.readPdfPagesAsMarkdown.mockClear()
    const resumed = parseResult(await runBatchAnalysisTool.execute(
      { scope: "file", path: pdfPath, instruction: "完整总结全部页面" },
      { casePath: CASE_PATH },
    ))

    expect(resumed).toMatchObject({
      taskId: first.taskId,
      autoResumed: true,
      status: "completed",
      completedFiles: 1,
      diagnostics: {
        requestedPages: 37,
        checkpointHitPages: 37,
        ocrBatchTasks: 0,
        singlePageRetryAttempts: 0,
      },
    })
    const resumedRanges = mocks.readPdfPagesAsMarkdown.mock.calls.map((call) => {
      const options = call[2] as { startPage: number; endPage: number }
      return [options.startPage, options.endPage]
    })
    expect(resumedRanges).toEqual([
      [13, 37],
      [13, 24],
    ])
    const completedCheckpoint = checkpoints.get(firstCheckpointPath) as {
      files: Array<{
        pdfPageAnalysis?: {
          nextPage: number
          windows: Array<{ startPage: number }>
          preparations?: Array<{ startPage: number; endPage: number }>
        }
      }>
    }
    expect(completedCheckpoint.files[0]?.pdfPageAnalysis?.nextPage).toBe(38)
    expect(completedCheckpoint.files[0]?.pdfPageAnalysis?.windows.map((window) => window.startPage))
      .toEqual([1, 13, 25, 37])
    expect(completedCheckpoint.files[0]?.pdfPageAnalysis?.preparations).toEqual([
      expect.objectContaining({ startPage: 1, endPage: 37 }),
      expect.objectContaining({ startPage: 13, endPage: 37 }),
    ])
  })

  it("automatically covers an 850-page PDF through the existing page reader", async () => {
    const largePdfPath = `${CASE_PATH}/materials/850-pages.pdf`
    mocks.getPdfPageCount.mockResolvedValue(850)
    mocks.getFileFingerprint.mockResolvedValue({
      sizeBytes: 340 * 1024 * 1024,
      modifiedNs: "1000",
      sha256: "e".repeat(64),
    })

    const result = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "file",
        path: largePdfPath,
        instruction: "完整总结全部页面",
      },
      { casePath: CASE_PATH },
    ))

    expect(result).toMatchObject({
      status: "completed",
      totalFiles: 1,
      completedFiles: 1,
      pendingFiles: 0,
    })
    expect(mocks.readPdfPagesAsMarkdown).toHaveBeenCalledTimes(72)
    expect(mocks.readPdfPagesAsMarkdown).toHaveBeenNthCalledWith(
      1,
      largePdfPath,
      undefined,
      expect.objectContaining({ startPage: 1, endPage: 850, completeness: "required" }),
    )
    expect(mocks.readPdfPagesAsMarkdown).toHaveBeenNthCalledWith(
      2,
      largePdfPath,
      undefined,
      expect.objectContaining({ startPage: 1, endPage: 12, completeness: "required" }),
    )
    expect(mocks.readPdfPagesAsMarkdown).toHaveBeenNthCalledWith(
      72,
      largePdfPath,
      undefined,
      expect.objectContaining({ startPage: 841, endPage: 850, completeness: "required" }),
    )
  })

  it("keeps a 48 MiB PDF in the supported 32-64 MiB range", async () => {
    const pdfPath = `${CASE_PATH}/materials/48-mib.pdf`
    mocks.getPdfPageCount.mockResolvedValue(10)
    mocks.getFileFingerprint.mockResolvedValue({
      sizeBytes: 48 * 1024 * 1024,
      modifiedNs: "1000",
      sha256: "f".repeat(64),
    })

    const result = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "file",
        path: pdfPath,
        instruction: "完整总结文件",
      },
      { casePath: CASE_PATH },
    ))

    expect(result).toMatchObject({
      status: "completed",
      totalFiles: 1,
      completedFiles: 1,
      skippedFiles: 0,
    })
    expect(mocks.readCaseDocumentText).toHaveBeenCalledWith(expect.objectContaining({
      absoluteFilePath: pdfPath,
    }))
    expect(mocks.readPdfPagesAsMarkdown).not.toHaveBeenCalled()
  })

  it("analyzes an oversized plain-text file through resumable byte windows", async () => {
    const largeTextPath = `${CASE_PATH}/materials/large.txt`
    mocks.listDirectoryEntries.mockResolvedValue({
      entries: [{
        name: "large.txt",
        path: largeTextPath,
        is_dir: false,
        size: 66 * 1024 * 1024,
        modified_ns: "1000",
      }],
      truncated: false,
      total: 1,
    })
    mocks.getFileFingerprint.mockResolvedValue({
      sizeBytes: 66 * 1024 * 1024,
      modifiedNs: "1000",
      sha256: "d".repeat(64),
    })

    const result = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "directory",
        path: "materials",
        instruction: "分块归纳大文本",
      },
      { casePath: CASE_PATH },
    ))

    expect(result.status).toBe("completed")
    expect(mocks.readTextFileRange).toHaveBeenCalledTimes(2)
    expect(mocks.readFile).not.toHaveBeenCalled()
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
    let outcome: unknown
    mocks.streamChat.mockImplementationOnce(async () => {
      controller.abort()
    })

    const result = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "case",
        instruction: "提取事实",
      },
      {
        casePath: CASE_PATH,
        signal: controller.signal,
        setOutcome: (nextOutcome) => { outcome = nextOutcome },
      },
    ))

    expect(result).toMatchObject({
      status: "partial",
      completedFiles: 0,
      failedFiles: 0,
      pendingFiles: 1,
      canResume: true,
    })
    expect(outcome).toMatchObject({
      status: "cancelled",
      recoveryAction: "resume",
      failureKind: "cancelled",
      scope: "case",
      taskId: result.taskId,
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

  it("rejects a generic historical taskId as a folder-skill resume source", async () => {
    setFiles(["materials/a.txt", "materials/b.txt"])
    const generic = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "directory",
        path: "materials",
        instruction: "逐份摘要",
        max_files_per_run: 1,
      },
      { casePath: CASE_PATH },
    ))
    const plan = createFolderPlan(["materials/a.txt", "materials/b.txt"])

    await expect(runBatchAnalysisTool.execute(
      {
        resume_task_id: generic.taskId,
        folder_plan_id: plan.planId,
      },
      { casePath: CASE_PATH, folderSkillPlan: plan },
    )).rejects.toMatchObject({ code: "PERMISSION_DENIED" })
  })

  it("pauses after the current batch when the directory changes and resumes only with the new plan", async () => {
    const initialPaths = Array.from({ length: 30 }, (_, index) => `materials/file-${index + 1}.txt`)
    const changedPaths = [...initialPaths, "materials/new-file.txt"]
    const initialPlan = createFolderPlan(initialPaths)
    let listingCall = 0
    mocks.listDirectoryEntries.mockImplementation(async () => {
      listingCall += 1
      const paths = listingCall === 1 ? initialPaths : changedPaths
      return {
        entries: paths.map((relativePath) => ({
          name: relativePath.split("/").pop() ?? relativePath,
          path: `${CASE_PATH}/${relativePath}`,
          is_dir: false,
          size: 100,
          modified_ns: "1000",
        })),
        truncated: false,
        total: paths.length,
        depthLimitReached: false,
        issues: [],
      }
    })

    const paused = parseResult(await runBatchAnalysisTool.execute(
      {
        scope: "directory",
        path: initialPlan.targetDirectory,
        folder_plan_id: initialPlan.planId,
      },
      { casePath: CASE_PATH, folderSkillPlan: initialPlan },
    ))

    expect(paused).toMatchObject({
      status: "partial",
      completedFiles: 20,
      pendingFiles: 10,
      folderSkill: {
        coverage: {
          status: "paused",
          total: 31,
          completed: 20,
          pending: 11,
        },
        continuation: {
          taskId: paused.taskId,
        },
      },
    })
    const continuation = paused.folderSkill?.continuation
    expect(continuation).toBeDefined()

    await expect(runBatchAnalysisTool.execute(
      {
        resume_task_id: paused.taskId,
        folder_plan_id: initialPlan.planId,
      },
      { casePath: CASE_PATH, folderSkillPlan: initialPlan },
    )).rejects.toMatchObject({ code: "FILE_CONFLICT" })

    const nextPlan = {
      ...continuation!.plan,
      userConfirmedSkipped: true,
    }
    const resumed = parseResult(await runBatchAnalysisTool.execute(
      {
        resume_task_id: paused.taskId,
        folder_plan_id: nextPlan.planId,
      },
      { casePath: CASE_PATH, folderSkillPlan: nextPlan },
    ))

    expect(resumed).toMatchObject({
      taskId: paused.taskId,
      status: "completed",
      completedFiles: 31,
      pendingFiles: 0,
      folderSkill: {
        coverage: {
          total: 31,
          completed: 31,
          pending: 0,
          completeCoverage: true,
        },
      },
    })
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

  it("keeps every persisted structured result within budget and records every dropped item", async () => {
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
      files: Array<{
        result?: {
          resultBudget?: {
            truncated?: boolean
            originalBytes?: number
            storedBytes?: number
            droppedItems?: Record<string, number>
          }
        }
      }>
      finalResult?: {
        resultBudget?: {
          truncated?: boolean
          originalBytes?: number
          storedBytes?: number
          droppedItems?: Record<string, number>
        }
      }
    }
    const byteLength = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

    expect(byteLength(checkpoint.files[0]!.result)).toBeLessThanOrEqual(32 * 1024)
    expect(byteLength(checkpoint.finalResult)).toBeLessThanOrEqual(32 * 1024)
    expect(checkpoint.finalResult?.resultBudget).toMatchObject({ truncated: true })
    expect(checkpoint.finalResult?.resultBudget?.originalBytes).toBeGreaterThan(
      checkpoint.finalResult?.resultBudget?.storedBytes ?? 0,
    )
    expect(Object.values(checkpoint.finalResult?.resultBudget?.droppedItems ?? {})
      .reduce((total, count) => total + count, 0)).toBeGreaterThan(0)
  })
})

describe("documentReadProgressRatio", () => {
  it("keeps the overall ratio from collapsing while a long OCR wait heartbeats", async () => {
    const { documentReadProgressRatio } = await import("@/lib/ai-tools/run-batch-analysis")
    const paged = { requestId: "r", completedPages: 600, totalPages: 809 }

    const working = documentReadProgressRatio({
      ...paged,
      stage: "pdf-ocr-progress",
      message: "已完成 600/809 页",
    })
    // 等待与单页补救每 5 秒心跳一次，此前它们落到 default 0.15。
    const waiting = documentReadProgressRatio({
      ...paged,
      stage: "ocr-wait",
      message: "正在等待 GLM-OCR 返回（已等待 48 秒）",
    })
    const retrying = documentReadProgressRatio({
      ...paged,
      stage: "pdf-ocr-retry",
      message: "第 601 页正在进行唯一一次单页补救",
    })

    expect(waiting).toBeGreaterThan(0.7)
    expect(retrying).toBeGreaterThan(0.7)
    expect(Math.min(waiting, retrying)).toBeGreaterThanOrEqual(working - 0.05)
  })
})

describe("describeResumeProgress", () => {
  const baseCheckpoint = {
    schemaVersion: 2,
    taskId: "batch-1",
    casePath: "/cases/demo",
    scopePath: "/cases/demo/materials/a.pdf",
    instruction: "总结",
    extensions: ["pdf"],
    allowSkipped: false,
    status: "partial" as const,
    createdAt: "",
    updatedAt: "",
  }

  it("states the carried-over progress, so a resume is not mistaken for a restart", () => {
    // The field case: OCR finished but the run was stopped before any window
    // completed. "Will resume" alone made it look like nothing was kept.
    const text = describeResumeProgress({
      ...baseCheckpoint,
      files: [{
        absolutePath: "/cases/demo/materials/a.pdf",
        relativePath: "materials/a.pdf",
        sizeBytes: 1,
        status: "pending",
        pdfPageAnalysis: { pageCount: 43, nextPage: 1, windows: [] },
      }],
    } as never)

    expect(text).toContain("materials/a.pdf")
    expect(text).toContain("已分析 0 段")
    expect(text).toContain("0/43 页")
  })

  it("counts finished windows and pages once some work has landed", () => {
    const text = describeResumeProgress({
      ...baseCheckpoint,
      files: [{
        absolutePath: "/cases/demo/materials/a.pdf",
        relativePath: "materials/a.pdf",
        sizeBytes: 1,
        status: "pending",
        pdfPageAnalysis: {
          pageCount: 43,
          nextPage: 25,
          windows: [
            { startPage: 1, endPage: 12, result: {} },
            { startPage: 13, endPage: 24, result: {} },
          ],
        },
      }],
    } as never)

    expect(text).toContain("已分析 2 段")
    expect(text).toContain("24/43 页")
  })

  it("reports file counts for a multi-file task", () => {
    const text = describeResumeProgress({
      ...baseCheckpoint,
      files: [
        { absolutePath: "/a", relativePath: "a.pdf", sizeBytes: 1, status: "completed" },
        { absolutePath: "/b", relativePath: "b.pdf", sizeBytes: 1, status: "pending" },
      ],
    } as never)

    expect(text).toContain("文件 1/2 已完成")
  })

  it("snapshots the inherited progress before the run advances past it", () => {
    // The snapshot has to be taken at resume time: by the time the outcome is
    // built the checkpoint has moved on and would report the final state, which
    // is indistinguishable from a run that started from scratch.
    const snapshot = captureResumeSnapshot({
      ...baseCheckpoint,
      files: [{
        absolutePath: "/cases/demo/materials/a.pdf",
        relativePath: "materials/a.pdf",
        sizeBytes: 1,
        status: "pending",
        pdfPageAnalysis: {
          pageCount: 43,
          nextPage: 25,
          windows: [
            { startPage: 1, endPage: 12, result: {} },
            { startPage: 13, endPage: 24, result: {} },
          ],
        },
      }],
    } as never)

    expect(snapshot).toEqual({ taskId: "batch-1", analysedWindows: 2, analysedPages: 24 })
  })
})
