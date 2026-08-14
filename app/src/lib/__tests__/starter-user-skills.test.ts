import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createDirectory: vi.fn(),
  listDirectory: vi.fn(),
  writeFile: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  createDirectory: mocks.createDirectory,
  listDirectory: mocks.listDirectory,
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
      name: "技能示例",
      contextType: "folder",
      group: "自定义技能",
      defaultSaveTarget: "drafts",
      conversationTitle: "技能示例：{basename}/",
    })
    expect(parsed.userPromptTemplate).toContain("# 1. 公司信息脱敏")
    expect(parsed.userPromptTemplate).toContain("深圳市张三公司")
    expect(parsed.userPromptTemplate).toContain("深圳市李四公司")
    expect(parsed.userPromptTemplate).toContain("例外白名单：熊大、熊二")
    expect(parsed.userPromptTemplate).toContain("（2011）深福法民二初字第0000号")
    expect(parsed.userPromptTemplate).toContain("0000000000000000号")
    expect(parsed.userPromptTemplate).toContain("输出位置：对应文件写入到 drafts 目录")
    expect(parsed.systemAddon).toContain("自定义 SKILL 的结构示例")
  })

  it("installs starter skills only when the user skill root is missing", async () => {
    mocks.listDirectory.mockRejectedValue(new Error("FILE_NOT_FOUND: 目录不存在"))

    await ensureStarterUserSkillsInitialized("/home/demo")

    expect(mocks.listDirectory).toHaveBeenCalledWith("/home/demo/.zhenguo/skills")
    expect(mocks.createDirectory).toHaveBeenCalledWith(
      "/home/demo/.zhenguo/skills/starter_document_desensitization/scripts",
    )
    expect(mocks.writeFile).toHaveBeenCalledWith(
      "/home/demo/.zhenguo/skills/starter_document_desensitization/SKILL.md",
      expect.stringContaining("name: 技能示例"),
    )
  })

  it("does not reinstall starter skills once the user skill root exists", async () => {
    mocks.listDirectory.mockResolvedValue([])

    await ensureStarterUserSkillsInitialized("/home/demo")

    expect(mocks.createDirectory).not.toHaveBeenCalled()
    expect(mocks.writeFile).not.toHaveBeenCalled()
  })
})
