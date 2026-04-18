import { listDirectory, readFile } from "@/commands/fs"
import { getUserHome } from "@/commands/system"
import { parseSkill, SkillParseError } from "@/lib/skill-parser"
import { resolveSkillIcon, type Skill, type SkillSource } from "@/lib/skills-registry"
import { joinPath, normalizePath } from "@/lib/path-utils"

export interface LoadExternalSkillsParams {
  scope: "user" | "case"
  casePath?: string
}

export interface ExternalSkillLoadError {
  source: "user" | "case"
  skillPath: string
  message: string
}

export interface LoadExternalSkillsResult {
  skills: Skill[]
  errors: ExternalSkillLoadError[]
}

async function resolveRootPath(params: LoadExternalSkillsParams): Promise<string | null> {
  if (params.scope === "case") {
    return params.casePath ? normalizePath(joinPath(params.casePath, ".zhenguo", "skills")) : null
  }

  const home = await getUserHome()
  return normalizePath(joinPath(home, ".zhenguo", "skills"))
}

function toError(
  source: "user" | "case",
  skillPath: string,
  error: unknown,
): ExternalSkillLoadError {
  if (error instanceof SkillParseError) {
    return {
      source,
      skillPath,
      message: error.message,
    }
  }

  return {
    source,
    skillPath,
    message: `${skillPath}: ${error instanceof Error ? error.message : String(error)}`,
  }
}

export async function loadExternalSkills(
  params: LoadExternalSkillsParams,
): Promise<LoadExternalSkillsResult> {
  const rootPath = await resolveRootPath(params)
  if (!rootPath) {
    return { skills: [], errors: [] }
  }

  let entries
  try {
    entries = await listDirectory(rootPath)
  } catch {
    return { skills: [], errors: [] }
  }

  const skills: Skill[] = []
  const errors: ExternalSkillLoadError[] = []
  const source: SkillSource = params.scope

  for (const entry of entries) {
    if (!entry.is_dir) {
      continue
    }

    const skillPath = normalizePath(joinPath(entry.path, "SKILL.md"))

    try {
      const raw = await readFile(skillPath)
      const parsed = parseSkill(raw, {
        source,
        filePath: skillPath,
      })

      skills.push({
        ...parsed,
        iconComponent: resolveSkillIcon(parsed.icon),
      })
    } catch (error) {
      errors.push(toError(params.scope, skillPath, error))
    }
  }

  return { skills, errors }
}
