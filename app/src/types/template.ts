export type TemplateScope = "user" | "case"

export interface TemplateFrontmatter {
  id: string
  name: string
  category: string
  description?: string
}

export interface Template extends TemplateFrontmatter {
  scope: TemplateScope
  path: string
  body: string
}
