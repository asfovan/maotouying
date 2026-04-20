import { createDirectory, deleteFile, writeFile } from "@/commands/fs"
import { joinPath, normalizePath } from "@/lib/path-utils"
import type { SkillContextType } from "@/lib/skills-registry"

const USER_SKILLS_ROOT = ".zhenguo/skills"
const DEFAULT_SYSTEM_ADDON =
  "请根据案件背景和技能说明，输出结构清晰、有法律实务意义的分析结果。"

function sanitizeSingleLine(value: string): string {
  return value.replace(/\r?\n+/g, " ").trim()
}

function getUserSkillDir(userHome: string, id: string): string {
  return normalizePath(joinPath(userHome, USER_SKILLS_ROOT, id))
}

export function generateSkillMd(params: {
  id: string
  name: string
  description: string
  contextType: SkillContextType
  userPrompt: string
}): string {
  const name = sanitizeSingleLine(params.name)
  const description = sanitizeSingleLine(params.description)
  const userPrompt = params.userPrompt.trim()

  return `---
id: ${params.id}
name: ${name}
description: ${description}
icon: Sparkles
context_type: ${params.contextType}
group: 自定义技能
default_save_target: notes
default_filename: "{date}-result"
conversation_title: "{name}"
---

## User Prompt

${userPrompt}

## System Addon

${DEFAULT_SYSTEM_ADDON}
`
}

export async function saveUserSkill(params: {
  id: string
  name: string
  description: string
  contextType: SkillContextType
  userPrompt: string
  userHome: string
}): Promise<void> {
  const skillDir = getUserSkillDir(params.userHome, params.id)
  const skillFilePath = normalizePath(joinPath(skillDir, "SKILL.md"))
  const scriptsDir = normalizePath(joinPath(skillDir, "scripts"))

  await createDirectory(scriptsDir)
  await writeFile(
    skillFilePath,
    generateSkillMd({
      id: params.id,
      name: params.name,
      description: params.description,
      contextType: params.contextType,
      userPrompt: params.userPrompt,
    }),
  )
}

export async function deleteUserSkill(params: {
  id: string
  userHome: string
}): Promise<void> {
  await deleteFile(getUserSkillDir(params.userHome, params.id))
}
