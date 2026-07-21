import { describe, expect, it } from "vitest"

import {
  buildFolderSkillWarningMessage,
  countFilesRecursive,
  FOLDER_SKILL_WARN_FILE_COUNT,
} from "@/hooks/use-run-skill"
import type { FileNode } from "@/types/case"
import type { FolderSkillExecutionPlan } from "@/lib/folder-skill-types"

const PLAN: FolderSkillExecutionPlan = {
  planId: "folder-plan-1",
  casePath: "/cases/demo",
  targetDirectory: "/cases/demo/materials",
  instruction: "逐份摘要",
  strategy: "comprehensive",
  strategyReason: "技能工作流程包含明确的全量覆盖要求。",
  searchTerms: [],
  workload: {
    totalFiles: 26,
    supportedFiles: 26,
    unsupportedFiles: 0,
    unreadableFiles: 0,
    totalBytes: 12 * 1024 * 1024,
    pdfFiles: 4,
    pdfTotalPages: 80,
    unknownSizeFiles: 0,
    unknownModifiedFiles: 0,
    unknownPdfPageFiles: 0,
    scanIssueCount: 0,
    files: [],
    scanIssues: [],
  },
  directoryFingerprint: "abc",
  batchSize: 20,
  estimatedBatchCount: 2,
  requiresConfirmation: true,
  confirmationReasons: ["文件数超过 20 个"],
  userConfirmedSkipped: false,
  createdAt: "2026-07-21T00:00:00.000Z",
}

describe("use-run-skill helpers", () => {
  it("counts nested files inside a directory tree", () => {
    const node: FileNode = {
      name: "materials",
      path: "/cases/demo/materials",
      is_dir: true,
      children: [
        {
          name: "contracts",
          path: "/cases/demo/materials/contracts",
          is_dir: true,
          children: [
            {
              name: "合同.pdf",
              path: "/cases/demo/materials/contracts/合同.pdf",
              is_dir: false,
            },
            {
              name: "补充协议.pdf",
              path: "/cases/demo/materials/contracts/补充协议.pdf",
              is_dir: false,
            },
          ],
        },
        {
          name: "timeline.md",
          path: "/cases/demo/materials/timeline.md",
          is_dir: false,
        },
      ],
    }

    expect(countFilesRecursive(node)).toBe(3)
  })

  it("returns zero for directories whose children are not loaded yet", () => {
    const node: FileNode = {
      name: "materials",
      path: "/cases/demo/materials",
      is_dir: true,
    }

    expect(countFilesRecursive(node)).toBe(0)
  })

  it("keeps the warning threshold at 20 files", () => {
    expect(FOLDER_SKILL_WARN_FILE_COUNT).toBe(20)
  })

  it("builds a warning message with strategy, batches, and coverage risk", () => {
    expect(buildFolderSkillWarningMessage(PLAN)).toContain("已递归预检 26 个文件")
    expect(buildFolderSkillWarningMessage(PLAN)).toContain("全面分批")
    expect(buildFolderSkillWarningMessage(PLAN)).toContain("预计 2 批")
    expect(buildFolderSkillWarningMessage(PLAN)).toContain("文件数超过 20 个")
  })
})
