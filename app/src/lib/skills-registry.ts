import type { LucideIcon } from "lucide-react"
import { Calendar, FileText, FolderSearch, ListChecks, Sparkles } from "lucide-react"
import { BUILT_IN_SKILLS, BUILT_IN_SKILL_LOAD_ERRORS } from "@/skills/built-in"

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

export const SKILL_GROUP_ORDER = ["文档摘要", "事实整理", "证据处理"] as const
export type SkillGroupLabel = (typeof SKILL_GROUP_ORDER)[number]

export const SKILL_ICON_MAP: Record<string, LucideIcon> = {
  Calendar,
  FileText,
  FolderSearch,
  ListChecks,
}

export function resolveSkillIcon(iconName: string): LucideIcon {
  return SKILL_ICON_MAP[iconName] ?? Sparkles
}

export function getSkill(id: string): Skill | undefined {
  return BUILT_IN_SKILLS.find((skill) => skill.id === id)
}

export function getSkillsForKind(kind: "file" | "directory"): Skill[] {
  return BUILT_IN_SKILLS.filter((skill) => {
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
      skills: BUILT_IN_SKILLS.filter((skill) => skill.group === label),
    }))
    .filter((group) => group.skills.length > 0)
}

export function getDefaultSkillGroup(): SkillGroupLabel {
  return SKILL_GROUP_ORDER[0]
}

export function getSkillLoadErrors() {
  return BUILT_IN_SKILL_LOAD_ERRORS
}

export { BUILT_IN_SKILLS }
