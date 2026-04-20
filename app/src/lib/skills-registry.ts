import type { LucideIcon } from "lucide-react"
import { Calendar, FileText, FolderSearch, ListChecks, Sparkles } from "lucide-react"
import { BUILT_IN_SKILLS, BUILT_IN_SKILL_LOAD_ERRORS } from "@/skills/built-in"
import type { ExternalSkillLoadError } from "@/lib/external-skills-loader"

export type SkillContextType = "file" | "folder" | "none"
export type SkillSource = "built-in" | "user" | "case"

export interface SkillFrontmatter {
  id: string
  name: string
  description: string
  icon: string
  contextType: SkillContextType
  group: string
  defaultSaveTarget: "drafts" | "notes"
  defaultFilename: string
  conversationTitle: string
}

export interface Skill extends SkillFrontmatter {
  source: SkillSource
  userPromptTemplate: string
  systemAddon: string
  iconComponent: LucideIcon
}

export interface SkillGroup {
  label: SkillGroupLabel
  skills: Skill[]
}

export const SKILL_GROUP_ORDER = ["文档摘要", "事实整理", "证据处理", "文书起草", "自定义技能"] as const
export type SkillGroupLabel = (typeof SKILL_GROUP_ORDER)[number]

let externalSkills: { user: Skill[]; case: Skill[] } = {
  user: [],
  case: [],
}

let externalSkillLoadErrors: { user: ExternalSkillLoadError[]; case: ExternalSkillLoadError[] } = {
  user: [],
  case: [],
}

export const SKILL_ICON_MAP: Record<string, LucideIcon> = {
  Calendar,
  FileText,
  FolderSearch,
  ListChecks,
}

export function resolveSkillIcon(iconName: string): LucideIcon {
  return SKILL_ICON_MAP[iconName] ?? Sparkles
}

/**
 * Merge precedence is fixed: built-in < user < case.
 * A later layer with the same id overrides the earlier layer.
 */
export function getAllSkills(): Skill[] {
  const merged = new Map<string, Skill>()
  const seenSources = new Map<string, SkillSource>()

  for (const skill of BUILT_IN_SKILLS) {
    merged.set(skill.id, skill)
    seenSources.set(skill.id, skill.source)
  }

  for (const skill of externalSkills.user) {
    const previousSource = seenSources.get(skill.id)
    if (previousSource) {
      console.info(`[skills] overriding "${skill.id}" from ${previousSource} with user`)
    }
    merged.set(skill.id, skill)
    seenSources.set(skill.id, skill.source)
  }

  for (const skill of externalSkills.case) {
    const previousSource = seenSources.get(skill.id)
    if (previousSource) {
      console.info(`[skills] overriding "${skill.id}" from ${previousSource} with case`)
    }
    merged.set(skill.id, skill)
    seenSources.set(skill.id, skill.source)
  }

  return [...merged.values()]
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
  return SKILL_GROUP_ORDER
    .map((label) => ({
      label,
      skills: getAllSkills().filter((skill) => skill.group === label),
    }))
    .filter((group) => group.skills.length > 0)
}

export function getDefaultSkillGroup(): SkillGroupLabel {
  return SKILL_GROUP_ORDER[0]
}

export function getSkillLoadErrors() {
  return [
    ...BUILT_IN_SKILL_LOAD_ERRORS,
    ...externalSkillLoadErrors.user,
    ...externalSkillLoadErrors.case,
  ]
}

export async function setExternalSkills(source: "user" | "case", skills: Skill[]): Promise<void> {
  externalSkills = {
    ...externalSkills,
    [source]: skills,
  }
}

export function setExternalSkillLoadErrors(
  source: "user" | "case",
  errors: ExternalSkillLoadError[],
): void {
  externalSkillLoadErrors = {
    ...externalSkillLoadErrors,
    [source]: errors,
  }
}

export function resetExternalSkills(): void {
  externalSkills = { user: [], case: [] }
  externalSkillLoadErrors = { user: [], case: [] }
}

export { BUILT_IN_SKILLS }
