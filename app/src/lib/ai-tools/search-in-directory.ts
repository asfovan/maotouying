import { searchInDirectory, type SearchDirectoryResult } from "@/commands/fs"
import type { AiToolDef } from "@/lib/ai-tools/registry"
import type { ToolExecutionOptions } from "@/lib/ai-tools/context"
import { getToolSpec } from "@/lib/ai-tools/definitions"
import { getFileName, normalizePath, relativePath } from "@/lib/path-utils"
import { assertWithinCase } from "@/lib/ai-tools/shared/case-paths"
import {
  clampInteger,
  getOptionalNumber,
  getRequiredString,
  throwIfAborted,
} from "@/lib/ai-tools/shared/common"

const SEARCH_DEFAULT_MAX_RESULTS = 50
const SEARCH_MAX_RESULTS = 200

interface SearchDirectoryArgs {
  path: string
  query: string
  case_sensitive?: boolean
  max_results?: number
}

function parseSearchDirectoryArgs(args: Record<string, unknown>): SearchDirectoryArgs {
  return {
    path: getRequiredString(args, "path"),
    query: getRequiredString(args, "query"),
    case_sensitive: args.case_sensitive === true,
    max_results: getOptionalNumber(args, "max_results"),
  }
}

async function executeSearchDirectory(
  args: SearchDirectoryArgs,
  casePath: string,
  options: ToolExecutionOptions = {},
): Promise<string> {
  const path = await assertWithinCase(args.path, casePath)
  const maxResults = clampInteger(
    args.max_results,
    SEARCH_DEFAULT_MAX_RESULTS,
    1,
    SEARCH_MAX_RESULTS,
  )
  options.onProgress?.(`正在搜索目录：${getFileName(path)}，文件较多时可能需要一些时间`)
  throwIfAborted(options.signal)
  const result = await searchInDirectory(
    path,
    args.query,
    args.case_sensitive === true,
    maxResults,
    casePath,
    {
      signal: options.signal,
      onProgress: options.onProgress,
    },
  )
  throwIfAborted(options.signal)

  const normalized: SearchDirectoryResult = {
    ...result,
    matches: result.matches.map((match) => ({
      ...match,
      file: relativePath(casePath, match.file) ?? normalizePath(match.file),
    })),
    skipped_files: result.skipped_files.map((item) => ({
      ...item,
      path: relativePath(casePath, item.path) ?? normalizePath(item.path),
    })),
  }

  return JSON.stringify(normalized, null, 2)
}

const spec = getToolSpec("search_in_directory")

export const searchInDirectoryTool: AiToolDef<Record<string, unknown>, string> = {
  name: "search_in_directory",
  description: spec.function.description,
  parameters: spec.function.parameters,
  permissions: ["read_case"],
  toolsets: ["general_chat"],
  execute: (args, ctx) => executeSearchDirectory(parseSearchDirectoryArgs(args), ctx.casePath, ctx),
}
