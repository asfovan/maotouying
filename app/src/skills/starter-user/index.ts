import documentDesensitizationStarterSkill from "./document-desensitization"

export interface StarterUserSkillDefinition {
  id: string
  raw: string
  filePath: string
}

export const STARTER_USER_SKILLS: StarterUserSkillDefinition[] = [
  documentDesensitizationStarterSkill,
]
