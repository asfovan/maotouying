import type {
  Skill,
  SkillContextType,
  SkillGroup,
  SkillSource,
} from "@/lib/skill-types"

export interface SkillFilter {
  query?: string
  source?: SkillSource | "all"
  group?: string | "all"
  contextType?: SkillContextType | "all"
}

export function mergeSkillCatalog(builtInSkills: Skill[], userSkills: Skill[]): Skill[] {
  const merged = new Map<string, Skill>()
  for (const skill of builtInSkills) {
    merged.set(skill.id, skill)
  }
  for (const skill of userSkills) {
    merged.set(skill.id, skill)
  }
  return [...merged.values()]
}

export function filterSkills(skills: Skill[], filter: SkillFilter): Skill[] {
  const query = filter.query?.trim().toLocaleLowerCase("zh-CN") ?? ""

  return skills.filter((skill) => {
    if (filter.source && filter.source !== "all" && skill.source !== filter.source) {
      return false
    }
    if (filter.group && filter.group !== "all" && skill.group !== filter.group) {
      return false
    }
    if (
      filter.contextType
      && filter.contextType !== "all"
      && skill.contextType !== filter.contextType
    ) {
      return false
    }
    if (!query) {
      return true
    }

    return `${skill.name}\n${skill.description}`
      .toLocaleLowerCase("zh-CN")
      .includes(query)
  })
}

export function groupSkills(skills: Skill[]): SkillGroup[] {
  const groups = new Map<string, Skill[]>()
  for (const skill of skills) {
    const group = groups.get(skill.group) ?? []
    group.push(skill)
    groups.set(skill.group, group)
  }

  const plannedOrder = new Map(
    ["文档摘要", "事实整理", "证据处理", "文书起草", "自定义技能"]
      .map((label, index) => [label, index]),
  )

  return [...groups.entries()]
    .sort(([left], [right]) => {
      const leftOrder = plannedOrder.get(left) ?? Number.MAX_SAFE_INTEGER
      const rightOrder = plannedOrder.get(right) ?? Number.MAX_SAFE_INTEGER
      return leftOrder - rightOrder || left.localeCompare(right, "zh-CN")
    })
    .map(([label, groupedSkills]) => ({ label, skills: groupedSkills }))
}
