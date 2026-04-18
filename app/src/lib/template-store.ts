import { createDirectory, listDirectory, readFile, saveAssistantContent, writeFile } from "@/commands/fs"
import { getUserHome } from "@/commands/system"
import { renderTemplate, type SkillContext } from "@/lib/skill-runner"
import { basename, joinPath, normalizePath, relativePath } from "@/lib/path-utils"
import type { Template, TemplateFrontmatter, TemplateScope } from "@/types/template"

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/

interface ParsedTemplateFrontmatter extends TemplateFrontmatter {
  body: string
}

function parseFrontmatter(raw: string, path: string): ParsedTemplateFrontmatter {
  const match = raw.match(FRONTMATTER_PATTERN)
  if (!match) {
    throw new Error(`${path}: 模板缺少 frontmatter`)
  }

  const [, frontmatterText = "", body = ""] = match
  const values = frontmatterText.split(/\r?\n/).reduce<Record<string, string>>((acc, line) => {
    const trimmed = line.trim()
    if (!trimmed) {
      return acc
    }

    const separatorIndex = trimmed.indexOf(":")
    if (separatorIndex <= 0) {
      return acc
    }

    const key = trimmed.slice(0, separatorIndex).trim()
    const value = trimmed.slice(separatorIndex + 1).trim().replace(/^["']|["']$/g, "")
    acc[key] = value
    return acc
  }, {})

  return {
    id: values.id ?? basename(path).replace(/\.md$/i, ""),
    name: values.name ?? basename(path).replace(/\.md$/i, ""),
    category: values.category ?? "未分类",
    description: values.description,
    body,
  }
}

async function listTemplateFiles(rootPath: string): Promise<string[]> {
  try {
    const entries = await listDirectory(rootPath)
    return entries
      .filter((entry) => !entry.is_dir && /\.md$/i.test(entry.name))
      .map((entry) => normalizePath(entry.path))
  } catch {
    return []
  }
}

async function loadTemplate(path: string, scope: TemplateScope, casePath?: string): Promise<Template> {
  const raw = await readFile(path)
  const parsed = parseFrontmatter(raw, path)

  return {
    id: parsed.id,
    name: parsed.name,
    category: parsed.category,
    description: parsed.description,
    body: parsed.body.trim(),
    scope,
    path: scope === "case" && casePath ? (relativePath(casePath, path) ?? normalizePath(path)) : normalizePath(path),
  }
}

export async function listTemplates(casePath?: string): Promise<Template[]> {
  const templates: Template[] = []

  try {
    const home = await getUserHome()
    const userFiles = await listTemplateFiles(joinPath(home, ".zhenguo", "templates"))
    for (const filePath of userFiles) {
      templates.push(await loadTemplate(filePath, "user"))
    }
  } catch {
    // Ignore user-level template failures and keep case-level templates available.
  }

  if (casePath) {
    const caseFiles = await listTemplateFiles(joinPath(casePath, "templates"))
    for (const filePath of caseFiles) {
      templates.push(await loadTemplate(filePath, "case", casePath))
    }
  }

  return templates.sort((left, right) => {
    if (left.scope !== right.scope) {
      return left.scope === "case" ? -1 : 1
    }
    return left.name.localeCompare(right.name, "zh-CN")
  })
}

export async function getTemplateById(id: string, casePath?: string): Promise<Template | null> {
  const templates = await listTemplates(casePath)
  return templates.find((item) => item.id === id) ?? null
}

export function renderTemplateBody(template: Template, context: SkillContext): string {
  return renderTemplate(template.body, context, {
    templateId: template.id,
    templateName: template.name,
    templateCategory: template.category,
  })
}

export function extractTemplatePlaceholders(template: Template): string[] {
  const matches = template.body.match(/\{([a-zA-Z_]+)\}/g) ?? []
  return [...new Set(matches.map((item) => item.slice(1, -1)))]
}

export async function copyTemplateToDrafts(
  casePath: string,
  template: Template,
  renderedBody: string,
): Promise<string> {
  const safeName = `${template.name.replace(/[\\/:*?"<>|]/g, "-")}.md`
  return saveAssistantContent(casePath, "drafts", safeName, renderedBody)
}

export async function copyUserTemplateToCase(casePath: string, template: Template): Promise<string> {
  const destination = joinPath(casePath, "templates", `${template.id}.md`)
  const frontmatter = [
    "---",
    `id: ${template.id}`,
    `name: ${template.name}`,
    `category: ${template.category}`,
    template.description ? `description: ${template.description}` : "",
    "---",
    "",
    template.body,
  ]
    .filter(Boolean)
    .join("\n")

  await createDirectory(joinPath(casePath, "templates")).catch(() => {})
  await writeFile(destination, frontmatter)
  return destination
}
