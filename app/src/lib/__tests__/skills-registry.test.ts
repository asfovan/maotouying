import { beforeEach, describe, expect, it } from "vitest"
import { renderTemplate } from "@/lib/skill-runner"
import {
  BUILT_IN_SKILLS,
  filterSkills,
  getSkill,
  getSkillGroups,
  getSkillsForKind,
  mergeSkillCatalog,
  resolveSkillIcon,
} from "@/lib/skills-registry"
import { useSkillCatalogStore } from "@/stores/skill-catalog-store"

describe("skills-registry", () => {
  beforeEach(() => {
    useSkillCatalogStore.setState({
      builtInSkills: BUILT_IN_SKILLS,
      userSkills: [],
      skills: BUILT_IN_SKILLS,
      status: "ready",
      errors: [],
      editorSession: null,
    })
  })

  it("registers the built-in skills", () => {
    expect(BUILT_IN_SKILLS).toHaveLength(2)
    expect(BUILT_IN_SKILLS.every((skill) => skill.iconComponent)).toBe(true)
    expect(getSkill("summarize_file")?.name).toBe("总结当前文件")
  })

  it("delegates folder coverage to the execution plan without a fixed sample limit", () => {
    const skill = getSkill("summarize_folder")

    expect(skill?.userPromptTemplate).toContain("文件数量、批次与覆盖范围以执行计划为准")
    expect(skill?.userPromptTemplate).not.toMatch(/至多 8 个|文件超过 8 个/)
    expect(skill?.systemAddon).toContain("全面模式不得抽样或遗漏支持文件")
    expect(skill?.systemAddon).not.toMatch(/至多 8 个|文件超过 8 个/)
  })

  it("groups skills in the planned order", () => {
    const groups = getSkillGroups()

    expect(groups.map((group) => group.label)).toEqual(["文档摘要"])
    expect(groups[0]?.skills.map((skill) => skill.id)).toEqual([
      "summarize_file",
      "summarize_folder",
    ])
  })

  it("filters skills by file or directory context", () => {
    expect(getSkillsForKind("file").map((skill) => skill.id)).toEqual(["summarize_file"])
    expect(getSkillsForKind("directory").map((skill) => skill.id)).toEqual(["summarize_folder"])
  })

  it("falls back to Sparkles when icon name is unknown", () => {
    expect(resolveSkillIcon("NotFoundIcon")).not.toBe(resolveSkillIcon("FileText"))
  })

  it("searches names and descriptions while applying filters", () => {
    expect(filterSkills(BUILT_IN_SKILLS, { query: "整体性", contextType: "folder" }))
      .toEqual([expect.objectContaining({ id: "summarize_folder" })])
    expect(filterSkills(BUILT_IN_SKILLS, { query: "整体性", contextType: "file" })).toEqual([])
    expect(filterSkills(BUILT_IN_SKILLS, {
      query: "摘要",
      group: "文档摘要",
      contextType: "file",
    })).toEqual([expect.objectContaining({ id: "summarize_file" })])
    expect(filterSkills(BUILT_IN_SKILLS, {
      query: "摘要",
      group: "证据处理",
      contextType: "file",
    })).toEqual([])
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
        skill.contextType === "file" ? fileContext : folderContext,
      )

      expect(rendered).toContain(skill.contextType === "file" ? "@contract.pdf" : "@evidence/")
      expect(rendered).toContain("一、")
      expect(rendered).toContain("风险提示")
      expect(rendered).toContain("需律师复核")
    }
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

  it("lets a user skill override a built-in skill with the same id", () => {
    const merged = mergeSkillCatalog(BUILT_IN_SKILLS, [
      {
        ...BUILT_IN_SKILLS[0]!,
        name: "用户版总结",
        source: "user",
      },
    ])

    expect(merged.find((skill) => skill.id === "summarize_file")?.name).toBe("用户版总结")
    expect(merged.filter((skill) => skill.id === "summarize_file")).toHaveLength(1)
  })
})
