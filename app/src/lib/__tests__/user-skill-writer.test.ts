import { beforeEach, describe, expect, it, vi } from "vitest"
import { createEmptySkillDraft } from "@/lib/skill-types"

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

function createDraft() {
  return {
    ...createEmptySkillDraft("user-abc"),
    name: "生成庭审提纲",
    description: "根据案件材料生成提纲",
    contextType: "folder" as const,
    group: "事实整理",
    icon: "ListChecks",
    conversationTitle: "庭审提纲：{caseName}",
    userPromptTemplate: "请先梳理争议焦点，再生成提纲。",
    systemAddon: "不得遗漏争议焦点。",
  }
}

describe("user-skill-writer", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("generates a complete user skill document", () => {
    const content = generateSkillMd(createDraft())

    expect(content).toContain("id: user-abc")
    expect(content).toContain("icon: ListChecks")
    expect(content).toContain("context_type: folder")
    expect(content).toContain("group: 事实整理")
    expect(content).toContain('conversation_title: "庭审提纲：{caseName}"')
    expect(content).toContain("不得遗漏争议焦点。")
  })

  it("creates the scripts directory and writes SKILL.md", async () => {
    await saveUserSkill({
      draft: createDraft(),
      userHome: "/home/demo",
    })

    expect(mocks.createDirectory).toHaveBeenCalledWith("/home/demo/.zhenguo/skills/user-abc/scripts")
    expect(mocks.writeFile).toHaveBeenCalledWith(
      "/home/demo/.zhenguo/skills/user-abc/SKILL.md",
      expect.stringContaining("请先梳理争议焦点"),
    )
  })

  it("preserves hidden save fields while editing", () => {
    const content = generateSkillMd({
      ...createDraft(),
      defaultSaveTarget: "drafts",
      defaultFilename: "{caseName}-hearing-{date}",
    })

    expect(content).toContain("default_save_target: drafts")
    expect(content).toContain('default_filename: "{caseName}-hearing-{date}"')
  })

  it("deletes the whole user skill directory", async () => {
    await deleteUserSkill({
      id: "user-abc",
      userHome: "/home/demo",
      source: "user",
    })

    expect(mocks.deleteFile).toHaveBeenCalledWith("/home/demo/.zhenguo/skills/user-abc")
  })

  it("edits and deletes a skill from its original directory even when the id differs", async () => {
    const draft = {
      ...createDraft(),
      id: "frontmatter-id",
      storageDirectoryName: "installed-skill-folder",
    }

    await saveUserSkill({ draft, userHome: "/home/demo" })
    await deleteUserSkill({
      id: draft.id,
      storageDirectoryName: draft.storageDirectoryName,
      userHome: "/home/demo",
      source: "user",
    })

    expect(mocks.writeFile).toHaveBeenCalledWith(
      "/home/demo/.zhenguo/skills/installed-skill-folder/SKILL.md",
      expect.any(String),
    )
    expect(mocks.deleteFile).toHaveBeenCalledWith(
      "/home/demo/.zhenguo/skills/installed-skill-folder",
    )
  })

  it("protects built-in skills from deletion", async () => {
    await expect(deleteUserSkill({
      id: "summarize_file",
      userHome: "/home/demo",
      source: "built-in",
    })).rejects.toThrow("内置技能为只读")

    expect(mocks.deleteFile).not.toHaveBeenCalled()
  })

  it("rejects unsafe skill ids before touching the file system", async () => {
    await expect(deleteUserSkill({
      id: "../../outside",
      userHome: "/home/demo",
      source: "user",
    })).rejects.toThrow("不安全字符")

    expect(mocks.deleteFile).not.toHaveBeenCalled()
  })
})
