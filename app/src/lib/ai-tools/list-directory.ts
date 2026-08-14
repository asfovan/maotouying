import { canonicalizePath, listDirectoryEntries } from "@/commands/fs"
import type { FileNode } from "@/types/case"
import type { AiToolDef } from "@/lib/ai-tools/registry"
import type { ToolExecutionOptions } from "@/lib/ai-tools/context"
import { getToolSpec } from "@/lib/ai-tools/definitions"
import { getFileExtension, getFileName, normalizePath, relativePath } from "@/lib/path-utils"
import { assertWithinCase } from "@/lib/ai-tools/shared/case-paths"
import {
  clampInteger,
  getOptionalNumber,
  getRequiredString,
  throwIfAborted,
} from "@/lib/ai-tools/shared/common"

const LIST_DEFAULT_MAX_ENTRIES = 100
const LIST_MAX_ENTRIES = 500

interface ListDirectoryArgs {
  path: string
  recursive?: boolean
  max_entries?: number
}

interface DirectoryListingEntry {
  name: string
  path: string
  type: "file" | "dir"
  size?: number
  ext?: string
}

function parseListDirectoryArgs(args: Record<string, unknown>): ListDirectoryArgs {
  return {
    path: getRequiredString(args, "path"),
    recursive: args.recursive === true,
    max_entries: getOptionalNumber(args, "max_entries"),
  }
}

function flattenDirectoryTree(
  nodes: FileNode[],
  casePath: string,
  recursive: boolean,
  entries: DirectoryListingEntry[] = [],
): DirectoryListingEntry[] {
  for (const node of nodes) {
    entries.push({
      name: node.name,
      path: relativePath(casePath, node.path) ?? normalizePath(node.path),
      type: node.is_dir ? "dir" : "file",
      size: node.size,
      ext: node.is_dir ? undefined : getFileExtension(node.path),
    })

    if (recursive && node.children?.length) {
      flattenDirectoryTree(node.children, casePath, true, entries)
    }
  }

  return entries
}

async function listCaseRootHint(
  casePath: string,
): Promise<DirectoryListingEntry[] | null> {
  try {
    const root = await canonicalizePath(casePath)
    const result = await listDirectoryEntries(root, {
      recursive: false,
      maxEntries: LIST_DEFAULT_MAX_ENTRIES,
      maxDepth: 1,
    })
    return flattenDirectoryTree(result.entries, casePath, false)
  } catch {
    return null
  }
}

async function executeListDirectory(
  args: ListDirectoryArgs,
  casePath: string,
  options: ToolExecutionOptions = {},
): Promise<string> {
  const recursive = args.recursive === true
  const maxEntries = clampInteger(args.max_entries, LIST_DEFAULT_MAX_ENTRIES, 1, LIST_MAX_ENTRIES)

  let path: string
  try {
    path = await assertWithinCase(args.path, casePath)
  } catch (error) {
    throwIfAborted(options.signal)
    const message = error instanceof Error ? error.message : String(error)
    const caseRootEntries = await listCaseRootHint(casePath)
    return JSON.stringify(
      {
        error: message,
        hint: caseRootEntries
          ? "下方 case_root_entries 是当前案件根目录的真实顶层条目；请改用其中一项的相对路径（例如 materials/xxx），不要凭空猜测目录名。"
          : undefined,
        case_root_entries: caseRootEntries ?? undefined,
      },
      null,
      2,
    )
  }

  options.onProgress?.(
    recursive ? `正在扫描目录：${getFileName(path)}` : `正在读取目录：${getFileName(path)}`,
  )
  throwIfAborted(options.signal)
  const result = await listDirectoryEntries(path, {
    recursive,
    maxEntries,
    maxDepth: recursive ? 8 : 1,
  })
  throwIfAborted(options.signal)
  const entries = flattenDirectoryTree(result.entries, casePath, false)

  return JSON.stringify(
    {
      entries,
      truncated: result.truncated,
      total: result.total,
    },
    null,
    2,
  )
}

const spec = getToolSpec("list_directory")

export const listDirectoryTool: AiToolDef<Record<string, unknown>, string> = {
  name: "list_directory",
  description: spec.function.description,
  parameters: spec.function.parameters,
  permissions: ["read_case"],
  toolsets: ["general_chat"],
  execute: (args, ctx) => executeListDirectory(parseListDirectoryArgs(args), ctx.casePath, ctx),
}
