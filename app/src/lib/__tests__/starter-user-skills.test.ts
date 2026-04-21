import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createDirectory: vi.fn(),
  fileExists: vi.fn(),
  writeFile: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  createDirectory: mocks.createDirectory,
  fileExists: mocks.fileExists,
  writeFile: mocks.writeFile,
}))

import { parseSkill } from "@/lib/skill-parser"
import { ensureStarterUserSkillsInitialized } from "@/lib/starter-user-skills"
import { STARTER_USER_SKILLS } from "@/skills/starter-user"

describe("starter-user-skills", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("ships a valid starter skill definition", () => {
    const skill = STARTER_USER_SKILLS[0]
    expect(skill).toBeDefined()

    const parsed = parseSkill(skill!.raw, {
      source: "user",
      filePath: skill!.filePath,
    })

    expect(parsed).toMatchObject({
      id: "starter_document_desensitization",
      contextType: "folder",
      group: "自定义技能",
      defaultSaveTarget: "drafts",
    })
    expect(parsed.userPromptTemplate).toContain("# 1. 公司信息脱敏")
    expect(parsed.userPromptTemplate).toContain("深圳市浩丰达爆破工程有限公司")
    expect(parsed.userPromptTemplate).toContain("例外白名单：张雄、黄倩")
    expect(parsed.userPromptTemplate).toContain("（2011）深福法民二初字第4607号")
    expect(parsed.userPromptTemplate).toContain("0010006320365724号")
    expect(parsed.userPromptTemplate).toContain("输出位置：对应文件写入到 drafts 目录")
    expect(parsed.systemAddon).toContain("本技能为用户自定义脱敏技能")
  })

  it("installs starter skills when the file is missing", async () => {
    mocks.fileExists.mockResolvedValue(false)

    await ensureStarterUserSkillsInitialized("/home/demo")

    expect(mocks.createDirectory).toHaveBeenCalledWith(
      "/home/demo/.zhenguo/skills/starter_document_desensitization/scripts",
    )
    expect(mocks.writeFile).toHaveBeenCalledWith(
      "/home/demo/.zhenguo/skills/starter_document_desensitization/SKILL.md",
      expect.stringContaining("文档脱敏（示例）"),
    )
  })

  it("skips starter skills that already exist", async () => {
    mocks.fileExists.mockImplementation(async (path: string) =>
      path === "/home/demo/.zhenguo/skills/starter_document_desensitization/SKILL.md")

    await ensureStarterUserSkillsInitialized("/home/demo")

    expect(mocks.createDirectory).not.toHaveBeenCalled()
    expect(mocks.writeFile).not.toHaveBeenCalled()
  })
})
