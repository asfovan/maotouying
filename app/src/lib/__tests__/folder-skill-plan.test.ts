import { beforeEach, describe, expect, it, vi } from "vitest"
import { Sparkles } from "lucide-react"

const mocks = vi.hoisted(() => ({
  listDirectoryEntries: vi.fn(),
  getPdfPageCount: vi.fn(),
  streamChat: vi.fn(),
  validateChatLlmConfig: vi.fn(() => null),
}))

vi.mock("@/commands/fs", () => ({
  listDirectoryEntries: mocks.listDirectoryEntries,
}))

vi.mock("@/commands/documents", () => ({
  getPdfPageCount: mocks.getPdfPageCount,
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
        selectedProvider: "openai",
        selectedModel: "test",
        apiKeys: { openai: "key" },
      },
    }),
  },
}))

import {
  createFolderSkillExecutionPlan,
  decideFolderSkillStrategy,
  scanFolderSkillWorkload,
} from "@/lib/folder-skill-plan"
import type { Skill } from "@/lib/skill-types"
import { createAppError } from "@/lib/app-error"

const CASE_PATH = "/cases/demo"
const TARGET_PATH = `${CASE_PATH}/materials`
const SKILL: Skill = {
  id: "folder-skill",
  name: "核对付款",
  description: "寻找与付款有关的材料并核对金额",
  icon: "Sparkles",
  iconComponent: Sparkles,
  contextType: "folder",
  group: "证据处理",
  defaultSaveTarget: "notes",
  defaultFilename: "result",
  conversationTitle: "核对付款",
  source: "user",
  userPromptTemplate: "核对付款情况",
  systemAddon: "只依据材料。",
}

function entries(count: number, extension = "txt") {
  return Array.from({ length: count }, (_, index) => ({
    name: `file-${index + 1}.${extension}`,
    path: `${TARGET_PATH}/file-${index + 1}.${extension}`,
    is_dir: false,
    size: 1024,
    modified_ns: `${1000 + index}`,
  }))
}

describe("folder skill planning", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listDirectoryEntries.mockResolvedValue({
      entries: entries(3),
      truncated: false,
      total: 3,
      depthLimitReached: false,
      issues: [],
    })
    mocks.getPdfPageCount.mockResolvedValue(10)
  })

  it("scans the real recursive listing and includes PDF pages and unsupported files", async () => {
    mocks.listDirectoryEntries.mockResolvedValue({
      entries: [
        ...entries(1),
        {
          name: "contract.pdf",
          path: `${TARGET_PATH}/nested/contract.pdf`,
          is_dir: false,
          size: 4096,
          modified_ns: "2000",
        },
        {
          name: "video.mp4",
          path: `${TARGET_PATH}/video.mp4`,
          is_dir: false,
          size: 8192,
          modified_ns: "3000",
        },
        {
          name: "scan.jpg",
          path: `${TARGET_PATH}/scan.jpg`,
          is_dir: false,
          size: 2048,
          modified_ns: "4000",
        },
      ],
      truncated: false,
      total: 4,
      depthLimitReached: false,
      issues: [],
    })
    mocks.getPdfPageCount.mockResolvedValue(42)

    const result = await scanFolderSkillWorkload({
      casePath: CASE_PATH,
      targetDirectory: TARGET_PATH,
    })

    expect(mocks.listDirectoryEntries).toHaveBeenCalledWith(TARGET_PATH, {
      recursive: true,
      maxEntries: 5_000,
    })
    expect(result.workload).toMatchObject({
      totalFiles: 4,
      supportedFiles: 3,
      unsupportedFiles: 1,
      totalBytes: 15_360,
      pdfTotalPages: 42,
    })
    expect(result.workload.files).toContainEqual(expect.objectContaining({
      relativePath: "materials/scan.jpg",
      extension: "jpg",
      supported: true,
    }))
    expect(result.directoryFingerprint).toHaveLength(16)
  })

  it("forces comprehensive mode for explicit full-coverage language", async () => {
    const planner = vi.fn()
    const decision = await decideFolderSkillStrategy({
      skillName: "逐份摘要",
      skillDescription: "摘要材料",
      renderedWorkflow: "请逐份处理全部材料，确保无遗漏。",
      workload: (await scanFolderSkillWorkload({
        casePath: CASE_PATH,
        targetDirectory: TARGET_PATH,
      })).workload,
    }, { planner })

    expect(decision.strategy).toBe("comprehensive")
    expect(planner).not.toHaveBeenCalled()
  })

  it("accepts a valid metadata-only retrieval decision", async () => {
    const decision = await decideFolderSkillStrategy({
      skillName: "核对付款",
      skillDescription: "寻找付款材料",
      renderedWorkflow: "找出涉及第二笔付款的材料并核对金额。",
      workload: (await scanFolderSkillWorkload({
        casePath: CASE_PATH,
        targetDirectory: TARGET_PATH,
      })).workload,
    }, {
      planner: async () => ({
        strategy: "retrieval",
        reason: "任务只关注第二笔付款。",
        searchTerms: ["第二笔付款", "付款金额"],
      }),
    })

    expect(decision).toEqual({
      strategy: "retrieval",
      reason: "任务只关注第二笔付款。",
      searchTerms: ["第二笔付款", "付款金额"],
    })
  })

  it("falls back to comprehensive mode when planner output is invalid", async () => {
    const workload = (await scanFolderSkillWorkload({
      casePath: CASE_PATH,
      targetDirectory: TARGET_PATH,
    })).workload
    const decision = await decideFolderSkillStrategy({
      skillName: "核对付款",
      skillDescription: "寻找付款材料",
      renderedWorkflow: "核对付款。",
      workload,
    }, { planner: async () => null })

    expect(decision.strategy).toBe("comprehensive")
    expect(decision.reason).toContain("避免遗漏")
  })

  it("does not fall back when membership access is rejected", async () => {
    const workload = (await scanFolderSkillWorkload({
      casePath: CASE_PATH,
      targetDirectory: TARGET_PATH,
    })).workload

    await expect(decideFolderSkillStrategy({
      skillName: "核对付款",
      skillDescription: "寻找付款材料",
      renderedWorkflow: "核对付款。",
      workload,
    }, {
      planner: async () => {
        throw createAppError("MEMBERSHIP_REQUIRED", "当前账号尚未开通猫头鹰会员。")
      },
    })).rejects.toMatchObject({ code: "MEMBERSHIP_REQUIRED" })
  })

  it("requires confirmation for each workload budget and statistics risk", async () => {
    mocks.listDirectoryEntries.mockResolvedValue({
      entries: [
        ...entries(21, "pdf").map((entry) => ({ ...entry, size: 5 * 1024 * 1024 })),
        {
          name: "legacy.doc",
          path: `${TARGET_PATH}/legacy.doc`,
          is_dir: false,
          size: undefined,
          modified_ns: undefined,
        },
      ],
      truncated: false,
      total: 22,
      depthLimitReached: false,
      issues: [{ path: `${TARGET_PATH}/locked`, message: "无法读取目录" }],
    })
    mocks.getPdfPageCount.mockResolvedValue(12)

    const plan = await createFolderSkillExecutionPlan({
      casePath: CASE_PATH,
      targetDirectory: TARGET_PATH,
      skill: SKILL,
      renderedWorkflow: "逐份核对全部付款材料。",
    })

    expect(plan.requiresConfirmation).toBe(true)
    expect(plan.confirmationReasons).toEqual(expect.arrayContaining([
      "文件数超过 20 个",
      "材料总大小超过 100 MB",
      "PDF 总页数超过 200 页",
      "有 1 个文件格式暂不支持，将跳过",
      "存在无法读取或无法完整统计的材料",
    ]))
    expect(plan.estimatedBatchCount).toBe(2)
  })

  it("rejects a directory that exceeds the manifest entry hard limit", async () => {
    mocks.listDirectoryEntries.mockResolvedValue({
      entries: entries(2),
      truncated: true,
      total: 5_001,
      depthLimitReached: false,
      issues: [],
    })

    await expect(scanFolderSkillWorkload({
      casePath: CASE_PATH,
      targetDirectory: TARGET_PATH,
    })).rejects.toMatchObject({ code: "INPUT_TOO_HEAVY" })
  })
})
