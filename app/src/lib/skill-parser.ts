import type { SkillContextType, SkillFrontmatter, SkillSource } from "@/lib/skills-registry"

export interface ParsedSkill extends SkillFrontmatter {
  source: SkillSource
  userPromptTemplate: string
  systemAddon: string
}

export type SkillParseErrorCode =
  | "invalid_format"
  | "invalid_frontmatter_line"
  | "missing_field"
  | "invalid_value"
  | "missing_section"

export class SkillParseError extends Error {
  code: SkillParseErrorCode
  filePath: string
  field?: string

  constructor(params: {
    code: SkillParseErrorCode
    filePath: string
    message: string
    field?: string
  }) {
    super(params.message)
    this.name = "SkillParseError"
    this.code = params.code
    this.filePath = params.filePath
    this.field = params.field
  }
}

interface ParseSkillOptions {
  source?: SkillSource
  filePath?: string
}

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/

function createError(
  filePath: string,
  code: SkillParseErrorCode,
  message: string,
  field?: string,
): SkillParseError {
  return new SkillParseError({
    code,
    filePath,
    field,
    message: `${filePath}: ${message}`,
  })
}

function stripWrappingQuotes(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1)
  }

  return value
}

function parseFrontmatter(frontmatter: string, filePath: string): Record<string, string> {
  const parsed: Record<string, string> = {}

  for (const line of frontmatter.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) {
      continue
    }

    const separatorIndex = trimmed.indexOf(":")
    if (separatorIndex <= 0) {
      throw createError(
        filePath,
        "invalid_frontmatter_line",
        `frontmatter 行格式非法：${trimmed}`,
      )
    }

    const key = trimmed.slice(0, separatorIndex).trim()
    const rawValue = trimmed.slice(separatorIndex + 1).trim()
    parsed[key] = stripWrappingQuotes(rawValue)
  }

  return parsed
}

function parseSections(body: string): Record<string, string> {
  const sections: Record<string, string> = {}
  const headingPattern = /^##\s+(.+?)\s*$/gm

  let currentTitle: string | null = null
  let currentContentStart = 0
  let match = headingPattern.exec(body)

  while (match) {
    if (currentTitle) {
      sections[currentTitle] = body.slice(currentContentStart, match.index).trim()
    }

    currentTitle = match[1]?.trim() ?? null
    currentContentStart = headingPattern.lastIndex
    match = headingPattern.exec(body)
  }

  if (currentTitle) {
    sections[currentTitle] = body.slice(currentContentStart).trim()
  }

  return sections
}

function requireField(
  frontmatter: Record<string, string>,
  field: string,
  filePath: string,
): string {
  const value = frontmatter[field]
  if (!value) {
    throw createError(filePath, "missing_field", `缺少必填字段 "${field}"`, field)
  }

  return value
}

function parseContextType(value: string, filePath: string): SkillContextType {
  if (value === "file" || value === "folder" || value === "none") {
    return value
  }

  throw createError(
    filePath,
    "invalid_value",
    `字段 "context_type" 取值非法：${value}`,
    "context_type",
  )
}

function parseSaveTarget(value: string, filePath: string): "drafts" | "notes" {
  if (value === "drafts" || value === "notes") {
    return value
  }

  throw createError(
    filePath,
    "invalid_value",
    `字段 "default_save_target" 取值非法：${value}`,
    "default_save_target",
  )
}

function normalizeGroup(value: string): string {
  if (value === "用户技能") {
    return "自定义技能"
  }

  return value
}

function requireSection(sections: Record<string, string>, title: string, filePath: string): string {
  const value = sections[title]
  if (!value) {
    throw createError(filePath, "missing_section", `缺少必填分节 "${title}"`, title)
  }

  return value
}

export function parseSkill(raw: string, options: ParseSkillOptions = {}): ParsedSkill {
  const filePath = options.filePath ?? "SKILL.md"
  const source = options.source ?? "built-in"
  const match = raw.match(FRONTMATTER_PATTERN)

  if (!match) {
    throw createError(filePath, "invalid_format", "SKILL.md 缺少合法 frontmatter")
  }

  const [, frontmatterText = "", bodyText = ""] = match
  const frontmatter = parseFrontmatter(frontmatterText, filePath)
  const sections = parseSections(bodyText)

  return {
    id: requireField(frontmatter, "id", filePath),
    name: requireField(frontmatter, "name", filePath),
    description: requireField(frontmatter, "description", filePath),
    icon: requireField(frontmatter, "icon", filePath),
    contextType: parseContextType(requireField(frontmatter, "context_type", filePath), filePath),
    group: normalizeGroup(requireField(frontmatter, "group", filePath)),
    defaultSaveTarget: parseSaveTarget(
      requireField(frontmatter, "default_save_target", filePath),
      filePath,
    ),
    defaultFilename: requireField(frontmatter, "default_filename", filePath),
    conversationTitle: requireField(frontmatter, "conversation_title", filePath),
    source,
    userPromptTemplate: requireSection(sections, "User Prompt", filePath),
    systemAddon: requireSection(sections, "System Addon", filePath),
  }
}
