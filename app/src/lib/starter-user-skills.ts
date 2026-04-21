import { createDirectory, fileExists, writeFile } from "@/commands/fs"
import { joinPath, normalizePath } from "@/lib/path-utils"
import { STARTER_USER_SKILLS } from "@/skills/starter-user"

const USER_SKILLS_ROOT = ".zhenguo/skills"

function getUserSkillDir(userHome: string, id: string): string {
  return normalizePath(joinPath(userHome, USER_SKILLS_ROOT, id))
}

export async function ensureStarterUserSkillsInitialized(userHome: string): Promise<void> {
  for (const definition of STARTER_USER_SKILLS) {
    const skillDir = getUserSkillDir(userHome, definition.id)
    const skillPath = normalizePath(joinPath(skillDir, "SKILL.md"))
    if (await fileExists(skillPath)) {
      continue
    }

    await createDirectory(normalizePath(joinPath(skillDir, "scripts")))
    await writeFile(skillPath, definition.raw)
  }
}
