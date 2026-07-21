import { listDirectory, readFile } from "@/commands/fs"
import { getUserHome } from "@/commands/system"
import { parseSkill, SkillParseError } from "@/lib/skill-parser"
import { resolveSkillIcon } from "@/lib/skill-icons"
import type { Skill } from "@/lib/skill-types"
import { isFileNotFoundError } from "@/lib/app-error"
import { joinPath, normalizePath } from "@/lib/path-utils"

export interface LoadExternalSkillsParams {
  scope: "user"
}

export interface ExternalSkillLoadError {
  source: "user"
  skillPath: string
  message: string
}

export interface LoadExternalSkillsResult {
  skills: Skill[]
  errors: ExternalSkillLoadError[]
}

async function resolveRootPath(): Promise<string> {
  const home = await getUserHome()
  return normalizePath(joinPath(home, ".zhenguo", "skills"))
}

function toError(
  skillPath: string,
  error: unknown,
): ExternalSkillLoadError {
  if (error instanceof SkillParseError) {
    return {
      source: "user",
      skillPath,
      message: error.message,
    }
  }

  return {
    source: "user",
    skillPath,
    message: `${skillPath}: ${error instanceof Error ? error.message : String(error)}`,
  }
}

export async function loadExternalSkills(
  _params: LoadExternalSkillsParams,
): Promise<LoadExternalSkillsResult> {
  const rootPath = await resolveRootPath()

  let entries
  try {
    entries = await listDirectory(rootPath)
  } catch (error) {
    return isFileNotFoundError(error)
      ? { skills: [], errors: [] }
      : { skills: [], errors: [toError(rootPath, error)] }
  }

  const skills: Skill[] = []
  const errors: ExternalSkillLoadError[] = []

  for (const entry of entries) {
    if (!entry.is_dir) {
      continue
    }

    const skillPath = normalizePath(joinPath(entry.path, "SKILL.md"))

    try {
      const raw = await readFile(skillPath)
      const parsed = parseSkill(raw, {
        source: "user",
        filePath: skillPath,
      })

      skills.push({
        ...parsed,
        storageDirectoryName: entry.name,
        iconComponent: resolveSkillIcon(parsed.icon),
      })
    } catch (error) {
      errors.push(toError(skillPath, error))
    }
  }

  return { skills, errors }
}
