import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createDirectory: vi.fn(),
  deleteFile: vi.fn(),
  writeFile: vi.fn(),
}))

vi.mock("@/commands/fs", () => ({
  createDirectory: mocks.createDirectory,
  deleteFile: mocks.deleteFile,
  writeFile: mocks.writeFile,
}))

import { deleteUserSkill, generateSkillMd, saveUserSkill } from "@/lib/user-skill-writer"

describe("user-skill-writer", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("generates a valid user skill document", () => {
    const content = generateSkillMd({
      id: "user-abc",
      name: "生成庭审提纲",
      description: "根据案件材料生成提纲",
      contextType: "folder",
      userPrompt: "请先梳理争议焦点，再生成提纲。",
    })

    expect(content).toContain("id: user-abc")
    expect(content).toContain("icon: Sparkles")
    expect(content).toContain("context_type: folder")
    expect(content).toContain("group: 自定义技能")
    expect(content).toContain('conversation_title: "{name}"')
    expect(content).toContain("## User Prompt")
    expect(content).toContain("## System Addon")
  })

  it("creates the scripts directory and writes SKILL.md", async () => {
    await saveUserSkill({
      id: "user-abc",
      name: "生成庭审提纲",
      description: "根据案件材料生成提纲",
      contextType: "none",
      userPrompt: "请输出提纲。",
      userHome: "/home/demo",
    })

    expect(mocks.createDirectory).toHaveBeenCalledWith("/home/demo/.zhenguo/skills/user-abc/scripts")
    expect(mocks.writeFile).toHaveBeenCalledWith(
      "/home/demo/.zhenguo/skills/user-abc/SKILL.md",
      expect.stringContaining("请输出提纲。"),
    )
  })

  it("deletes the whole user skill directory", async () => {
    await deleteUserSkill({
      id: "user-abc",
      userHome: "/home/demo",
    })

    expect(mocks.deleteFile).toHaveBeenCalledWith("/home/demo/.zhenguo/skills/user-abc")
  })
})
