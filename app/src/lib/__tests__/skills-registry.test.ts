import { beforeEach, describe, expect, it } from "vitest"
import { renderTemplate } from "@/lib/skill-runner"
import {
  BUILT_IN_SKILLS,
  getAllSkills,
  getSkill,
  getSkillGroups,
  getSkillsForKind,
  resetExternalSkills,
  resolveSkillIcon,
  setExternalSkills,
} from "@/lib/skills-registry"

describe("skills-registry", () => {
  beforeEach(() => {
    resetExternalSkills()
  })

  it("registers all five built-in skills", () => {
    expect(BUILT_IN_SKILLS).toHaveLength(5)
    expect(BUILT_IN_SKILLS.every((skill) => skill.iconComponent)).toBe(true)
    expect(getSkill("summarize_file")?.name).toBe("总结当前文件")
    expect(getSkill("build_evidence_index")?.name).toBe("生成证据目录")
  })

  it("groups skills in the planned order", () => {
    const groups = getSkillGroups()

    expect(groups.map((group) => group.label)).toEqual(["文档摘要", "事实整理", "证据处理", "文书起草"])
    expect(groups[0]?.skills.map((skill) => skill.id)).toEqual([
      "summarize_file",
      "summarize_folder",
    ])
  })

  it("filters skills by file or directory context", () => {
    expect(getSkillsForKind("file").map((skill) => skill.id)).toEqual([
      "summarize_file",
      "draft_from_template",
    ])
    expect(getSkillsForKind("directory").map((skill) => skill.id)).toEqual([
      "summarize_folder",
      "extract_timeline",
      "build_evidence_index",
      "draft_from_template",
    ])
  })

  it("falls back to Sparkles when icon name is unknown", () => {
    const fallbackIcon = resolveSkillIcon("NotFoundIcon")
    const builtInIcon = resolveSkillIcon("FileText")

    expect(fallbackIcon).not.toBe(builtInIcon)
    expect(fallbackIcon).toBeDefined()
  })

  it("renders every built-in user prompt with mentions and legal review sections", () => {
    const fileContext = {
      currentCase: {
        name: "示例案件",
        path: "/cases/demo",
        createdAt: "2026-04-18",
      },
      selectedPath: "/cases/demo/materials/contracts/contract.pdf",
      selectedKind: "file" as const,
    }
    const folderContext = {
      currentCase: {
        name: "示例案件",
        path: "/cases/demo",
        createdAt: "2026-04-18",
      },
      selectedPath: "/cases/demo/materials/evidence",
      selectedKind: "directory" as const,
    }

    for (const skill of BUILT_IN_SKILLS) {
      const rendered = renderTemplate(
        skill.userPromptTemplate,
        skill.contextType === "file"
          ? fileContext
          : skill.contextType === "folder"
            ? folderContext
            : {
                currentCase: {
                  name: "示例案件",
                  path: "/cases/demo",
                  caseNumber: "（2026）示例001号",
                  createdAt: "2026-04-18",
                },
              },
        skill.id === "draft_from_template" ? { templateName: "起诉状模板" } : undefined,
      )

      if (skill.contextType === "file") {
        expect(rendered).toContain("@contract.pdf")
      } else if (skill.contextType === "folder") {
        expect(rendered).toContain("@evidence/")
      }
      if (skill.id !== "draft_from_template" && skill.id !== "extract_timeline") {
        expect(rendered).toContain("一、")
        expect(rendered).toContain("风险提示")
        expect(rendered).toContain("需律师复核")
      }
    }
  })

  it("keeps extract timeline date regex patterns single-escaped", () => {
    const prompt = getSkill("extract_timeline")?.userPromptTemplate

    expect(prompt).toContain("\\d{4}年\\d{1,2}月\\d{1,2}日")
    expect(prompt).toContain("\\d{4}-\\d{1,2}-\\d{1,2}")
    expect(prompt).toContain("\\d{4}/\\d{1,2}/\\d{1,2}")

    expect(prompt).not.toContain("\\\\d{4}年\\\\d{1,2}月\\\\d{1,2}日")
    expect(prompt).not.toContain("\\\\d{4}-\\\\d{1,2}-\\\\d{1,2}")
    expect(prompt).not.toContain("\\\\d{4}/\\\\d{1,2}/\\\\d{1,2}")
  })

  it("keeps unknown placeholders as literals during template rendering", () => {
    const rendered = renderTemplate("标题：{basename} / {unknown_token}", {
      currentCase: {
        name: "示例案件",
        path: "/cases/demo",
        createdAt: "2026-04-18",
      },
      selectedPath: "/cases/demo/materials/contracts/contract.pdf",
      selectedKind: "file",
    })

    expect(rendered).toContain("contract.pdf")
    expect(rendered).toContain("{unknown_token}")
  })

  it("merges external skills with case > user > built-in priority", async () => {
    await setExternalSkills("user", [
      {
        ...BUILT_IN_SKILLS[0]!,
        name: "用户版总结",
        source: "user",
      },
    ])
    await setExternalSkills("case", [
      {
        ...BUILT_IN_SKILLS[0]!,
        name: "案件版总结",
        source: "case",
      },
    ])

    expect(getSkill("summarize_file")?.name).toBe("案件版总结")
    expect(getAllSkills().some((skill) => skill.source === "case")).toBe(true)
  })
})
