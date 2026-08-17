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
import { runBatchAnalysisTool } from "@/lib/ai-tools/run-batch-analysis"
import { webSearchTool } from "@/lib/ai-tools/web-search"
import { readMemoryTool } from "@/lib/ai-tools/read-memory"
import { writeMemoryTool } from "@/lib/ai-tools/write-memory"
import { buildMentionContext } from "@/lib/ai-tools/mention-context"
import { getModel, getProvider, type ProviderId } from "@/lib/zhenguo-models"
import { createToolCallRecords } from "@/lib/ai-tools/tool-call-records"
import {
  executeRegisteredTool,
  getRegisteredAiTool,
  getToolDefinitionsForToolset,
  registerAiTool,
  type ToolsetTag,
} from "@/lib/ai-tools/registry"
import type { AiToolReference, ToolExecutionOptions } from "@/lib/ai-tools/context"
import type { WorkflowChatToolName } from "@/lib/chat-slash-commands"
import { parseToolArguments } from "@/lib/ai-tools/shared/common"
import { assertWithinCase } from "@/lib/ai-tools/shared/case-paths"
import { parseToolArgumentsFromMarkup } from "@/lib/content-tool-call-parser"
import {
  attachToolOutcomeToError,
  type ToolExecutionResponse,
  type ToolOutcome,
} from "@/lib/ai-tool-outcome"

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
  runBatchAnalysisTool,
  readMemoryTool,
  writeMemoryTool,
  webSearchTool,
]

for (const tool of GENERAL_CHAT_TOOLS) {
  registerAiTool(tool)
}

// 仅当 provider 需要应用层 web_search(目前只有 GLM,因为它没有原生 server tool)
// 且用户授权联网时,才把这个工具下发给 LLM。
// 其他 provider(OpenAI 用原生 server tool;Anthropic / KIMI / MiniMax / DeepSeek 不支持)
// 应当在 LLM 请求里完全不出现这个工具。
const WEB_TOOL_NAMES = new Set<string>([webSearchTool.name])
const CHAT_WORKFLOW_TOOL_NAMES = new Set<WorkflowChatToolName>([
  "run_document_desensitization",
  "run_contract_review",
  "run_timeline_extraction",
])

export interface GetAiToolDefinitionsOptions {
  providerId?: ProviderId
  selectedModel?: string
  webSearchEnabled?: boolean
  mentionedFiles?: readonly AiToolReference[]
  /** 本轮由斜杠命令显式触发的工作流工具;未设置时普通聊天不下发任何工作流工具。 */
  workflowCommandTool?: WorkflowChatToolName
}

function modelUsesApplicationWebSearch(
  providerId: ProviderId | undefined,
  selectedModel: string | undefined,
): boolean {
  if (!providerId) return false
  const provider = getProvider(providerId)
  return getModel(providerId, selectedModel ?? provider.defaultModel).webSearch === "application"
}

export { assertWithinCase, buildMentionContext, createToolCallRecords }

export function getAiToolDefinitions(
  toolset: ToolsetTag = "general_chat",
  options: GetAiToolDefinitionsOptions = {},
): ToolDefinition[] {
  let all = getToolDefinitionsForToolset(toolset)
  if (toolset === "general_chat") {
    all = all.filter((tool) => (
      !CHAT_WORKFLOW_TOOL_NAMES.has(tool.function.name as WorkflowChatToolName)
      || tool.function.name === options.workflowCommandTool
    ))
  }
  const references = options.mentionedFiles ?? []
  if (references.length > 0) {
    all = all.filter((tool) => tool.function.name !== "read_by_ref")
  }
  if (references.length > 0 && references.every((reference) => reference.kind === "file")) {
    const hiddenForFileReferences = new Set([
      "list_directory",
      "search_in_directory",
    ])
    all = all.filter((tool) => !hiddenForFileReferences.has(tool.function.name))
  }
  const exposeWebSearch =
    options.webSearchEnabled === true
    && modelUsesApplicationWebSearch(options.providerId, options.selectedModel)
  if (exposeWebSearch) {
    return all
  }
  return all.filter((tool) => !WEB_TOOL_NAMES.has(tool.function.name))
}

function parseToolCallArguments(name: string, argumentsText: string): Record<string, unknown> {
  try {
    return parseToolArguments(argumentsText)
  } catch (error) {
    const tool = getRegisteredAiTool(name)
    const fallbackArgs = parseToolArgumentsFromMarkup(
      name,
      argumentsText,
      tool
        ? [
            {
              type: "function",
              function: {
                name,
                description: tool.description,
                parameters: tool.parameters,
              },
            },
          ]
        : undefined,
    )
    if (fallbackArgs) {
      return fallbackArgs
    }
    throw error
  }
}

export async function executeToolCall(
  call: Pick<ToolCallRequest, "function"> | { name: string; arguments: Record<string, unknown> },
  casePath: string,
  options: ToolExecutionOptions = {},
): Promise<string> {
  return (await executeToolCallDetailed(call, casePath, options)).content
}

export async function executeToolCallDetailed(
  call: Pick<ToolCallRequest, "function"> | { name: string; arguments: Record<string, unknown> },
  casePath: string,
  options: ToolExecutionOptions = {},
): Promise<ToolExecutionResponse> {
  const name = "function" in call ? call.function.name : call.name
  const args = "function" in call ? parseToolCallArguments(name, call.function.arguments) : call.arguments
  let outcome: ToolOutcome | undefined
  let result: unknown
  try {
    result = await executeRegisteredTool(name, args, {
      ...options,
      casePath,
      setOutcome: (nextOutcome) => {
        outcome = nextOutcome
        options.setOutcome?.(nextOutcome)
      },
    })
  } catch (error) {
    throw outcome ? attachToolOutcomeToError(error, outcome) : error
  }
  return {
    content: typeof result === "string" ? result : JSON.stringify(result, null, 2),
    ...(outcome ? { outcome } : {}),
  }
}
