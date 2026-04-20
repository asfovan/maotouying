import type { LucideIcon } from "lucide-react"
import { parseSkill, SkillParseError } from "@/lib/skill-parser"
import type { Skill } from "@/lib/skills-registry"
import summarizeFileDefinition from "./summarize-file"
import summarizeFolderDefinition from "./summarize-folder"
import extractTimelineDefinition from "./extract-timeline"
import buildEvidenceIndexDefinition from "./build-evidence-index"
import draftFromTemplateDefinition from "./draft-from-template"

interface BuiltInSkillDefinition {
  raw: string
  iconComponent: LucideIcon
  filePath: string
}

const DEFINITIONS: BuiltInSkillDefinition[] = [
  summarizeFileDefinition,
  summarizeFolderDefinition,
  extractTimelineDefinition,
  buildEvidenceIndexDefinition,
  draftFromTemplateDefinition,
]

export const BUILT_IN_SKILL_LOAD_ERRORS: SkillParseError[] = []

function loadBuiltInSkill(definition: BuiltInSkillDefinition): Skill | null {
  try {
    return {
      ...parseSkill(definition.raw, {
        source: "built-in",
        filePath: definition.filePath,
      }),
      iconComponent: definition.iconComponent,
    }
  } catch (error) {
    const parseError =
      error instanceof SkillParseError
        ? error
        : new SkillParseError({
            code: "invalid_format",
            filePath: definition.filePath,
            message: `${definition.filePath}: ${error instanceof Error ? error.message : String(error)}`,
          })

    console.warn(parseError.message)
    BUILT_IN_SKILL_LOAD_ERRORS.push(parseError)
    return null
  }
}

export const BUILT_IN_SKILLS: Skill[] = DEFINITIONS.flatMap((definition) => {
  const skill = loadBuiltInSkill(definition)
  return skill ? [skill] : []
})
