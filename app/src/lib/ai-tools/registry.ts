import type { ToolDefinition } from "@/lib/llm-client"
import type { PermissionTag } from "@/lib/permissions"
import type { AiToolContext } from "@/lib/ai-tools/context"
import { getReferenceScopeDenial } from "@/lib/ai-tools/reference-scope"

export type ToolsetTag = "general_chat" | "document_task"

export interface AiToolDef<TArgs = Record<string, unknown>, TResult = string> {
  name: string
  description: string
  parameters: ToolDefinition["function"]["parameters"]
  permissions: PermissionTag[]
  toolsets: ToolsetTag[]
  execute: (args: TArgs, ctx: AiToolContext) => Promise<TResult>
  resultPreviewForUI?: (result: TResult) => string
  resultSummaryForLLM?: (result: TResult) => string
}

export type { AiToolContext } from "@/lib/ai-tools/context"

const REGISTRY = new Map<string, AiToolDef<Record<string, unknown>, string>>()

export function registerAiTool(def: AiToolDef<Record<string, unknown>, string>): void {
  REGISTRY.set(def.name, def)
}

export function getRegisteredAiTool(
  name: string,
): AiToolDef<Record<string, unknown>, string> | undefined {
  return REGISTRY.get(name)
}

export function getToolsForToolset(toolset: ToolsetTag): AiToolDef<Record<string, unknown>, string>[] {
  return [...REGISTRY.values()].filter((tool) => tool.toolsets.includes(toolset))
}

export function getToolDefinitionsForToolset(toolset: ToolsetTag): ToolDefinition[] {
  return getToolsForToolset(toolset).map((tool) => ({
    type: "function",
    permissions: tool.permissions,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }))
}

export async function executeRegisteredTool(
  name: string,
  args: unknown,
  ctx: AiToolContext,
): Promise<unknown> {
  const tool = getRegisteredAiTool(name)
  if (!tool) {
    throw new Error(`未知工具：${name}`)
  }

  const normalizedArgs = args as Record<string, unknown>
  const referenceScopeDenial = await getReferenceScopeDenial(name, normalizedArgs, ctx)
  if (referenceScopeDenial) {
    return referenceScopeDenial
  }

  return tool.execute(normalizedArgs, ctx)
}
