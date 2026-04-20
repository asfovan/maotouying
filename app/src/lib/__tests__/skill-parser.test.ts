import { describe, expect, it } from "vitest"
import { parseSkill, SkillParseError } from "@/lib/skill-parser"

const VALID_SKILL = `---
id: summarize_file
name: 总结当前文件
description: 结构化摘要
icon: FileText
context_type: file
group: 文档摘要
default_save_target: notes
default_filename: "{filestem}-summary-{date}"
conversation_title: "总结文件：{basename}"
---

## User Prompt

请总结 \`@{basename}\`（{relative_path}）。

按以下结构输出：
- 一、基本情况
- 二、风险提示
- 三、需律师复核

## System Addon

本技能为"总结当前文件"。
`

describe("skill-parser", () => {
  it("parses a valid SKILL.md document", () => {
    const parsed = parseSkill(VALID_SKILL, {
      filePath: "fixtures/valid-skill.md",
    })

    expect(parsed.id).toBe("summarize_file")
    expect(parsed.contextType).toBe("file")
    expect(parsed.defaultSaveTarget).toBe("notes")
    expect(parsed.userPromptTemplate).toContain("@{basename}")
    expect(parsed.systemAddon).toContain("总结当前文件")
  })

  it("supports reversed section order", () => {
    const reversed = VALID_SKILL.replace(
      /## User Prompt[\s\S]*## System Addon[\s\S]*/,
      `## System Addon

本技能为"总结当前文件"。

## User Prompt

请总结 \`@{basename}\`（{relative_path}）。

按以下结构输出：
- 一、基本情况
- 二、风险提示
- 三、需律师复核
`,
    )

    const parsed = parseSkill(reversed, {
      filePath: "fixtures/reversed-skill.md",
    })

    expect(parsed.systemAddon).toContain("总结当前文件")
    expect(parsed.userPromptTemplate).toContain("一、基本情况")
  })

  it("throws a structured error when required fields are missing", () => {
    expect(() =>
      parseSkill(
        VALID_SKILL.replace("name: 总结当前文件\n", ""),
        { filePath: "fixtures/missing-name.md" },
      ),
    ).toThrowError(SkillParseError)

    try {
      parseSkill(VALID_SKILL.replace("name: 总结当前文件\n", ""), {
        filePath: "fixtures/missing-name.md",
      })
    } catch (error) {
      expect(error).toBeInstanceOf(SkillParseError)
      expect((error as SkillParseError).field).toBe("name")
      expect((error as SkillParseError).message).toContain("fixtures/missing-name.md")
    }
  })

  it("rejects invalid context_type values", () => {
    expect(() =>
      parseSkill(
        VALID_SKILL.replace("context_type: file", "context_type: document"),
        { filePath: "fixtures/invalid-context.md" },
      ),
    ).toThrow(/context_type/)
  })

  it("normalizes legacy 用户技能 group names", () => {
    const parsed = parseSkill(
      VALID_SKILL.replace("group: 文档摘要", "group: 用户技能"),
      { filePath: "fixtures/legacy-user-skill.md" },
    )

    expect(parsed.group).toBe("自定义技能")
  })
})
