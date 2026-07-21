import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  getUserHome: vi.fn(),
  listDirectory: vi.fn(),
  readFile: vi.fn(),
}))

vi.mock("@/commands/system", () => ({
  getUserHome: mocks.getUserHome,
}))

vi.mock("@/commands/fs", () => ({
  listDirectory: mocks.listDirectory,
  readFile: mocks.readFile,
}))

import { loadExternalSkills } from "@/lib/external-skills-loader"

const VALID_SKILL = `---
id: custom_skill
name: 自定义技能
description: 测试用技能
icon: FileText
context_type: none
group: 文书起草
default_save_target: drafts
default_filename: "custom-{date}"
conversation_title: "自定义技能"
---

## User Prompt

请输出测试内容。

## System Addon

本技能仅用于测试。
`

describe("external-skills-loader", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("loads user skills from the configured root", async () => {
    mocks.getUserHome.mockResolvedValue("/home/demo")
    mocks.listDirectory.mockResolvedValue([
      { name: "custom", path: "/home/demo/.zhenguo/skills/custom", is_dir: true },
    ])
    mocks.readFile.mockResolvedValue(VALID_SKILL)

    const result = await loadExternalSkills({ scope: "user" })

    expect(mocks.listDirectory).toHaveBeenCalledWith("/home/demo/.zhenguo/skills")
    expect(result.errors).toEqual([])
    expect(result.skills[0]).toMatchObject({
      id: "custom_skill",
      source: "user",
      storageDirectoryName: "custom",
    })
  })

  it("collects parse failures without throwing", async () => {
    mocks.getUserHome.mockResolvedValue("/home/demo")
    mocks.listDirectory.mockResolvedValue([
      { name: "broken", path: "/home/demo/.zhenguo/skills/broken", is_dir: true },
    ])
    mocks.readFile.mockResolvedValue("not-a-skill")

    const result = await loadExternalSkills({ scope: "user" })

    expect(result.skills).toEqual([])
    expect(result.errors[0]?.message).toContain("SKILL.md 缺少合法 frontmatter")
  })
})
