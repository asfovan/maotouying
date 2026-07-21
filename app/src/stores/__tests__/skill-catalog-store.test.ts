import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  loadExternalSkills: vi.fn(),
}))

vi.mock("@/lib/external-skills-loader", () => ({
  loadExternalSkills: mocks.loadExternalSkills,
}))

import { BUILT_IN_SKILLS } from "@/skills/built-in"
import {
  isSkillEditorDirty,
  useSkillCatalogStore,
} from "@/stores/skill-catalog-store"

describe("skill-catalog-store", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useSkillCatalogStore.setState({
      builtInSkills: BUILT_IN_SKILLS,
      userSkills: [],
      skills: BUILT_IN_SKILLS,
      status: "idle",
      errors: [],
      editorSession: null,
    })
  })

  it("loads global user skills and applies user override precedence", async () => {
    mocks.loadExternalSkills.mockResolvedValue({
      skills: [
        {
          ...BUILT_IN_SKILLS[0]!,
          source: "user",
          name: "我的文件总结",
        },
      ],
      errors: [],
    })

    await useSkillCatalogStore.getState().refresh()

    expect(mocks.loadExternalSkills).toHaveBeenCalledWith({ scope: "user" })
    expect(useSkillCatalogStore.getState()).toMatchObject({
      status: "ready",
      userSkills: [expect.objectContaining({ name: "我的文件总结" })],
    })
    expect(
      useSkillCatalogStore.getState().skills.find((skill) => skill.id === "summarize_file")?.name,
    ).toBe("我的文件总结")
  })

  it("keeps the previous catalog available when refresh fails", async () => {
    const userSkill = {
      ...BUILT_IN_SKILLS[0]!,
      id: "user-existing",
      source: "user" as const,
    }
    useSkillCatalogStore.setState({
      userSkills: [userSkill],
      skills: [...BUILT_IN_SKILLS, userSkill],
    })
    mocks.loadExternalSkills.mockRejectedValue(new Error("home unavailable"))

    await useSkillCatalogStore.getState().refresh()

    expect(useSkillCatalogStore.getState().status).toBe("error")
    expect(useSkillCatalogStore.getState().skills).toContainEqual(
      expect.objectContaining({ id: "user-existing" }),
    )
    expect(useSkillCatalogStore.getState().errors[0]?.message).toContain("home unavailable")
  })

  it("keeps an editor draft in the independent catalog store until explicitly closed", () => {
    useSkillCatalogStore.getState().startCreate()
    useSkillCatalogStore.getState().updateDraft({ name: "庭审提纲" })

    expect(useSkillCatalogStore.getState().editorSession?.draft.name).toBe("庭审提纲")
    expect(isSkillEditorDirty(useSkillCatalogStore.getState().editorSession)).toBe(true)

    useSkillCatalogStore.getState().closeEditor()
    expect(useSkillCatalogStore.getState().editorSession).toBeNull()
  })
})
