import { describe, expect, it } from "vitest"
import { Sparkles } from "lucide-react"
import { getSkill } from "@/lib/skills-registry"
import { buildSkillExecution } from "@/lib/skill-runner"
import type { FolderSkillExecutionPlan } from "@/lib/folder-skill-types"

describe("skill-runner", () => {
  it("renders an execution snapshot while preserving the real prompt", () => {
    const skill = getSkill("summarize_file")
    expect(skill).toBeDefined()

    const execution = buildSkillExecution({
      skill: skill!,
      context: {
        currentCase: {
          name: "示例案件",
          path: "/cases/demo",
          createdAt: "2026-04-18",
        },
        selectedPath: "/cases/demo/materials/contracts/contract.pdf",
        selectedKind: "file",
      },
    })

    expect(execution.userMessage).toContain("run_batch_analysis")
    expect(execution.userMessage).toContain('scope: "file"')
    expect(execution.displayContent).toBe("已应用技能：总结当前文件")
    expect(execution.skillMeta).toMatchObject({
      skillId: "summarize_file",
      skillName: "总结当前文件",
      systemAddon: expect.stringContaining("总结当前文件"),
    })
    expect(execution.mentionedFiles).toEqual([
      {
        title: "contract.pdf",
        path: "/cases/demo/materials/contracts/contract.pdf",
        kind: "file",
      },
    ])
    expect(execution.conversationTitle).toBe("总结文件：contract.pdf")
  })

  it("supports {name} placeholders in generated conversation titles", () => {
    const execution = buildSkillExecution({
      skill: {
        id: "user-abc",
        name: "生成庭审提纲",
        description: "测试技能",
        icon: "Sparkles",
        iconComponent: Sparkles,
        contextType: "none",
        group: "自定义技能",
        defaultSaveTarget: "notes",
        defaultFilename: "{date}-result",
        conversationTitle: "{name}",
        source: "user",
        userPromptTemplate: "请输出结果。",
        systemAddon: "测试",
      },
      context: {
        currentCase: {
          name: "示例案件",
          path: "/cases/demo",
          createdAt: "2026-04-18",
        },
      },
    })

    expect(execution.conversationTitle).toBe("生成庭审提纲")
  })

  it("binds a folder execution plan into the cross-window skill snapshot", () => {
    const skill = getSkill("summarize_folder")
    expect(skill).toBeDefined()
    const plan: FolderSkillExecutionPlan = {
      planId: "folder-plan-1",
      casePath: "/cases/demo",
      targetDirectory: "/cases/demo/materials",
      instruction: "逐份摘要全部材料",
      strategy: "comprehensive",
      strategyReason: "明确要求逐份处理。",
      searchTerms: [],
      workload: {
        totalFiles: 30,
        supportedFiles: 30,
        unsupportedFiles: 0,
        unreadableFiles: 0,
        totalBytes: 3000,
        pdfFiles: 0,
        pdfTotalPages: 0,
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
      userConfirmedSkipped: true,
      createdAt: "2026-07-21T00:00:00.000Z",
    }

    const execution = buildSkillExecution({
      skill: skill!,
      context: {
        currentCase: {
          name: "示例案件",
          path: "/cases/demo",
          createdAt: "2026-07-21",
        },
        selectedPath: plan.targetDirectory,
        selectedKind: "directory",
      },
      folderPlan: plan,
    })

    expect(execution.folderPlan).toEqual(plan)
    expect(execution.skillMeta.folderPlan).toEqual(plan)
    expect(execution.systemAddon).toContain("folder-plan-1")
    expect(execution.systemAddon).toContain("文件数量、批大小和覆盖范围只以本执行计划为准")
    expect(execution.systemAddon).toContain("不得只处理首批")
  })
})
