import { create } from "zustand"
import { BUILT_IN_SKILLS, BUILT_IN_SKILL_LOAD_ERRORS } from "@/skills/built-in"
import { loadExternalSkills } from "@/lib/external-skills-loader"
import { mergeSkillCatalog } from "@/lib/skill-catalog-utils"
import {
  createEmptySkillDraft,
  toEditableSkillDraft,
  type EditableSkillDraft,
  type Skill,
} from "@/lib/skill-types"

export interface SkillCatalogError {
  source: "built-in" | "user"
  skillPath: string
  message: string
}

export interface SkillEditorSession {
  mode: "create" | "edit"
  draft: EditableSkillDraft
  original: EditableSkillDraft
}

interface SkillCatalogState {
  builtInSkills: Skill[]
  userSkills: Skill[]
  skills: Skill[]
  status: "idle" | "loading" | "ready" | "error"
  errors: SkillCatalogError[]
  editorSession: SkillEditorSession | null
  refresh: () => Promise<void>
  startCreate: () => void
  startEdit: (skill: Skill) => void
  updateDraft: (patch: Partial<EditableSkillDraft>) => void
  closeEditor: () => void
}

let refreshGeneration = 0

function builtInErrors(): SkillCatalogError[] {
  return BUILT_IN_SKILL_LOAD_ERRORS.map((error) => ({
    source: "built-in",
    skillPath: error.filePath,
    message: error.message,
  }))
}

export function createUserSkillId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `user-${crypto.randomUUID()}`
  }
  return `user-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function isSkillEditorDirty(session: SkillEditorSession | null): boolean {
  return Boolean(session && JSON.stringify(session.draft) !== JSON.stringify(session.original))
}

export const useSkillCatalogStore = create<SkillCatalogState>((set) => ({
  builtInSkills: BUILT_IN_SKILLS,
  userSkills: [],
  skills: BUILT_IN_SKILLS,
  status: "idle",
  errors: builtInErrors(),
  editorSession: null,

  refresh: async () => {
    const generation = ++refreshGeneration
    set({ status: "loading" })

    try {
      const result = await loadExternalSkills({ scope: "user" })
      if (generation !== refreshGeneration) {
        return
      }
      const userSkills = mergeSkillCatalog([], result.skills)
      set({
        userSkills,
        skills: mergeSkillCatalog(BUILT_IN_SKILLS, userSkills),
        status: "ready",
        errors: [
          ...builtInErrors(),
          ...result.errors.map((error) => ({ ...error, source: "user" as const })),
        ],
      })
    } catch (error) {
      if (generation !== refreshGeneration) {
        return
      }
      set((state) => ({
        skills: mergeSkillCatalog(BUILT_IN_SKILLS, state.userSkills),
        status: "error",
        errors: [
          ...builtInErrors(),
          {
            source: "user",
            skillPath: "",
            message: `无法读取用户技能目录：${error instanceof Error ? error.message : String(error)}`,
          },
        ],
      }))
    }
  },

  startCreate: () => {
    const draft = createEmptySkillDraft(createUserSkillId())
    set({ editorSession: { mode: "create", draft, original: { ...draft } } })
  },

  startEdit: (skill) => {
    const draft = toEditableSkillDraft(skill)
    set({ editorSession: { mode: "edit", draft, original: { ...draft } } })
  },

  updateDraft: (patch) => set((state) => (
    state.editorSession
      ? {
          editorSession: {
            ...state.editorSession,
            draft: { ...state.editorSession.draft, ...patch },
          },
        }
      : {}
  )),

  closeEditor: () => set({ editorSession: null }),
}))
