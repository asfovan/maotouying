import { BUILT_IN_SKILLS } from "@/skills/built-in"
import { useSkillCatalogStore } from "@/stores/skill-catalog-store"
import { groupSkills } from "@/lib/skill-catalog-utils"
import type { Skill, SkillGroup } from "@/lib/skill-types"

export {
  DEFAULT_USER_SKILL_CONVERSATION_TITLE,
  DEFAULT_USER_SKILL_FILENAME,
  DEFAULT_USER_SKILL_GROUP,
  DEFAULT_USER_SKILL_ICON,
  DEFAULT_USER_SKILL_SAVE_TARGET,
  DEFAULT_USER_SKILL_SYSTEM_ADDON,
  SKILL_GROUP_ORDER,
  createEmptySkillDraft,
  toEditableSkillDraft,
} from "@/lib/skill-types"
export type {
  EditableSkillDraft,
  Skill,
  SkillContextType,
  SkillFrontmatter,
  SkillGroup,
  SkillGroupLabel,
  SkillSaveTarget,
  SkillSource,
} from "@/lib/skill-types"
export { SKILL_ICON_MAP, resolveSkillIcon } from "@/lib/skill-icons"
export {
  filterSkills,
  groupSkills,
  mergeSkillCatalog,
} from "@/lib/skill-catalog-utils"
export type { SkillFilter } from "@/lib/skill-catalog-utils"
export { BUILT_IN_SKILLS }

export function getAllSkills(): Skill[] {
  return useSkillCatalogStore.getState().skills
}

export function getSkill(id: string): Skill | undefined {
  return getAllSkills().find((skill) => skill.id === id)
}

export function getSkillsForKind(kind: "file" | "directory"): Skill[] {
  return getAllSkills().filter((skill) => {
    if (skill.contextType === "none") {
      return true
    }
    return kind === "file" ? skill.contextType === "file" : skill.contextType === "folder"
  })
}

export function getSkillGroups(): SkillGroup[] {
  return groupSkills(getAllSkills())
}

export function getDefaultSkillGroup(): string {
  return "文档摘要"
}
