import { glmWebSearch } from "@/commands/web"
import { useAppStore } from "@/stores/app-store"
import type { AiToolDef } from "@/lib/ai-tools/registry"
import type { ToolExecutionOptions } from "@/lib/ai-tools/context"
import { getToolSpec } from "@/lib/ai-tools/definitions"
import {
  clampInteger,
  getRequiredString,
  throwIfAborted,
} from "@/lib/ai-tools/shared/common"

const DEFAULT_MAX_RESULTS = 5
const HARD_MAX_RESULTS = 10

interface WebSearchArgs {
  query: string
  max_results?: number
}

function parseArgs(args: Record<string, unknown>): WebSearchArgs {
  return {
    query: getRequiredString(args, "query"),
    max_results:
      typeof args.max_results === "number" && Number.isFinite(args.max_results)
        ? args.max_results
        : undefined,
  }
}

async function executeWebSearch(
  args: WebSearchArgs,
  options: ToolExecutionOptions = {},
): Promise<string> {
  const maxResults = clampInteger(args.max_results, DEFAULT_MAX_RESULTS, 1, HARD_MAX_RESULTS)
  options.onProgress?.(`正在联网搜索：${args.query}`)
  throwIfAborted(options.signal)

  // 当前 web_search 仅通过 GLM 的 /web_search Tool API 实现,
  // 因此从 store 拿 GLM 这一家的 key,跟普通 chat 共用一把,无需用户额外配置。
  // 工具是否对当前 provider 暴露,由 getAiToolDefinitions 控制——这里直接调用即可。
  const glmKey = useAppStore.getState().llmConfig.apiKeys.glm ?? ""

  const result = await glmWebSearch(glmKey, args.query, { maxResults })
  throwIfAborted(options.signal)

  return JSON.stringify(result, null, 2)
}

const spec = getToolSpec("web_search")

export const webSearchTool: AiToolDef<Record<string, unknown>, string> = {
  name: "web_search",
  description: spec.function.description,
  parameters: spec.function.parameters,
  permissions: [],
  toolsets: ["general_chat"],
  execute: (args, ctx) => executeWebSearch(parseArgs(args), ctx),
}
