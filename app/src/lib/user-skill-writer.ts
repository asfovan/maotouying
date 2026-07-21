import { createDirectory, deleteFile, writeFile } from "@/commands/fs"
import { joinPath, normalizePath } from "@/lib/path-utils"
import type { EditableSkillDraft, SkillSource } from "@/lib/skill-types"

const USER_SKILLS_ROOT = ".zhenguo/skills"

function sanitizeSingleLine(value: string): string {
  return value.replace(/\r?\n+/g, " ").trim()
}

export function getUserSkillDir(userHome: string, id: string): string {
  const invalid =
    !id.trim()
    || id === "."
    || id === ".."
    || id.length > 128
    || /[\\/<>:"|?*\u0000-\u001f]/.test(id)
  if (invalid) {
    throw new Error("技能 ID 包含不安全字符，无法写入用户技能目录。")
  }
  return normalizePath(joinPath(userHome, USER_SKILLS_ROOT, id))
}

function assertUserSkill(source: SkillSource): void {
  if (source !== "user") {
    throw new Error("内置技能为只读，不能修改或删除。")
  }
}

export function generateSkillMd(draft: EditableSkillDraft): string {
  assertUserSkill(draft.source)
  const name = sanitizeSingleLine(draft.name)
  const description = sanitizeSingleLine(draft.description)
  const group = sanitizeSingleLine(draft.group)
  const icon = sanitizeSingleLine(draft.icon)
  const defaultFilename = sanitizeSingleLine(draft.defaultFilename)
  const conversationTitle = sanitizeSingleLine(draft.conversationTitle)
  const userPrompt = draft.userPromptTemplate.trim()
  const systemAddon = draft.systemAddon.trim()

  return `---
id: ${draft.id}
name: ${name}
description: ${description}
icon: ${icon}
context_type: ${draft.contextType}
group: ${group}
default_save_target: ${draft.defaultSaveTarget}
default_filename: "${defaultFilename}"
conversation_title: "${conversationTitle}"
---

## User Prompt

${userPrompt}

## System Addon

${systemAddon}
`
}

export async function saveUserSkill(params: {
  draft: EditableSkillDraft
  userHome: string
}): Promise<void> {
  assertUserSkill(params.draft.source)
  const skillDir = getUserSkillDir(params.userHome, params.draft.storageDirectoryName)
  const skillFilePath = normalizePath(joinPath(skillDir, "SKILL.md"))
  const scriptsDir = normalizePath(joinPath(skillDir, "scripts"))

  await createDirectory(scriptsDir)
  await writeFile(skillFilePath, generateSkillMd(params.draft))
}

export async function deleteUserSkill(params: {
  id: string
  storageDirectoryName?: string
  userHome: string
  source: SkillSource
}): Promise<void> {
  assertUserSkill(params.source)
  await deleteFile(getUserSkillDir(
    params.userHome,
    params.storageDirectoryName ?? params.id,
  ))
}
