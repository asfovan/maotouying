import type { LucideIcon } from "lucide-react"

export type SkillContextType = "file" | "folder" | "none"
export type SkillSource = "built-in" | "user"
export type SkillSaveTarget = "drafts" | "notes"

export interface SkillFrontmatter {
  id: string
  name: string
  description: string
  icon: string
  contextType: SkillContextType
  group: string
  defaultSaveTarget: SkillSaveTarget
  defaultFilename: string
  conversationTitle: string
}

export interface Skill extends SkillFrontmatter {
  source: SkillSource
  storageDirectoryName?: string
  userPromptTemplate: string
  systemAddon: string
  iconComponent: LucideIcon
}

export interface EditableSkillDraft extends SkillFrontmatter {
  source: "user"
  storageDirectoryName: string
  userPromptTemplate: string
  systemAddon: string
}

export interface SkillGroup {
  label: string
  skills: Skill[]
}

export const SKILL_GROUP_ORDER = [
  "文档摘要",
  "事实整理",
  "证据处理",
  "文书起草",
  "自定义技能",
] as const

export type SkillGroupLabel = (typeof SKILL_GROUP_ORDER)[number]

export const DEFAULT_USER_SKILL_GROUP: SkillGroupLabel = "自定义技能"
export const DEFAULT_USER_SKILL_ICON = "Sparkles"
export const DEFAULT_USER_SKILL_SAVE_TARGET: SkillSaveTarget = "notes"
export const DEFAULT_USER_SKILL_FILENAME = "{date}-result"
export const DEFAULT_USER_SKILL_CONVERSATION_TITLE = "{name}"
export const DEFAULT_USER_SKILL_SYSTEM_ADDON =
  "请根据案件背景和技能说明，输出结构清晰、有法律实务意义的分析结果。"

export function toEditableSkillDraft(skill: Skill): EditableSkillDraft {
  if (skill.source !== "user") {
    throw new Error("内置技能为只读，不能创建编辑草稿。")
  }

  return {
    id: skill.id,
    name: skill.name,
    description: skill.description,
    icon: skill.icon,
    contextType: skill.contextType,
    group: skill.group,
    defaultSaveTarget: skill.defaultSaveTarget,
    defaultFilename: skill.defaultFilename,
    conversationTitle: skill.conversationTitle,
    source: "user",
    storageDirectoryName: skill.storageDirectoryName ?? skill.id,
    userPromptTemplate: skill.userPromptTemplate,
    systemAddon: skill.systemAddon,
  }
}

export function createEmptySkillDraft(id: string): EditableSkillDraft {
  return {
    id,
    name: "",
    description: "",
    icon: DEFAULT_USER_SKILL_ICON,
    contextType: "none",
    group: DEFAULT_USER_SKILL_GROUP,
    defaultSaveTarget: DEFAULT_USER_SKILL_SAVE_TARGET,
    defaultFilename: DEFAULT_USER_SKILL_FILENAME,
    conversationTitle: DEFAULT_USER_SKILL_CONVERSATION_TITLE,
    source: "user",
    storageDirectoryName: id,
    userPromptTemplate: "",
    systemAddon: DEFAULT_USER_SKILL_SYSTEM_ADDON,
  }
}
