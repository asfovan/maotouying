import type { ToolCallRequest, ToolDefinition } from "@/lib/llm-client"
import { readByRefTool } from "@/lib/ai-tools/read-by-ref"
import { readFileTool } from "@/lib/ai-tools/read-file"
import { listDirectoryTool } from "@/lib/ai-tools/list-directory"
import { searchInDirectoryTool } from "@/lib/ai-tools/search-in-directory"
import { writeTextFileTool } from "@/lib/ai-tools/write-text-file"
import { writeDocxFileTool } from "@/lib/ai-tools/write-docx-file"
import { proposeTextPatchTool } from "@/lib/ai-tools/propose-text-patch"
import { runDocumentDesensitizationTool } from "@/lib/ai-tools/run-document-desensitization"
import { runContractReviewTool } from "@/lib/ai-tools/run-contract-review"
import { runTimelineExtractionTool } from "@/lib/ai-tools/run-timeline-extraction"
import { buildMentionContext } from "@/lib/ai-tools/mention-context"
import { createToolCallRecords } from "@/lib/ai-tools/tool-call-records"
import {
  executeRegisteredTool,
  getToolDefinitionsForToolset,
  registerAiTool,
  type ToolsetTag,
} from "@/lib/ai-tools/registry"
import type { ToolExecutionOptions } from "@/lib/ai-tools/context"
import { parseToolArguments } from "@/lib/ai-tools/shared/common"
import { assertWithinCase } from "@/lib/ai-tools/shared/case-paths"

const GENERAL_CHAT_TOOLS = [
  readByRefTool,
  readFileTool,
  listDirectoryTool,
  searchInDirectoryTool,
  writeTextFileTool,
  writeDocxFileTool,
  proposeTextPatchTool,
  runDocumentDesensitizationTool,
  runContractReviewTool,
  runTimelineExtractionTool,
]

for (const tool of GENERAL_CHAT_TOOLS) {
  registerAiTool(tool)
}

export { assertWithinCase, buildMentionContext, createToolCallRecords }

export function getAiToolDefinitions(toolset: ToolsetTag = "general_chat"): ToolDefinition[] {
  return getToolDefinitionsForToolset(toolset)
}

export const TOOL_DEFINITIONS = getAiToolDefinitions("general_chat")

export async function executeToolCall(
  call: Pick<ToolCallRequest, "function"> | { name: string; arguments: Record<string, unknown> },
  casePath: string,
  options: ToolExecutionOptions = {},
): Promise<string> {
  const name = "function" in call ? call.function.name : call.name
  const args = "function" in call ? parseToolArguments(call.function.arguments) : call.arguments
  const result = await executeRegisteredTool(name, args, { ...options, casePath })
  return typeof result === "string" ? result : JSON.stringify(result, null, 2)
}
