import type { AiToolContext, AiToolDef } from "@/lib/ai-tools/registry"
import { getToolSpec } from "@/lib/ai-tools/definitions"
import { getRequiredString } from "@/lib/ai-tools/shared/common"
import { resolveToolResultRef } from "@/lib/tool-result-refs"

interface ReadByRefArgs {
  ref: string
}

function parseReadByRefArgs(args: Record<string, unknown>): ReadByRefArgs {
  return {
    ref: getRequiredString(args, "ref"),
  }
}

async function executeReadByRef(args: ReadByRefArgs, context: AiToolContext): Promise<string> {
  try {
    const resolved = await resolveToolResultRef(args.ref, context)
    const result = resolved.stale
      ? `此引用对应的文件已被修改，以下是当前内容。\n\n${resolved.result}`
      : resolved.result

    return JSON.stringify(
      {
        tool: resolved.ref.toolName,
        args: resolved.ref.args,
        result,
        stale: resolved.stale,
        ...(resolved.stale
          ? { warning: "此引用对应的文件已被修改，以下是当前内容。" }
          : {}),
      },
      null,
      2,
    )
  } catch (error) {
    if (error instanceof Error && (
      error.message === "REF_NOT_FOUND"
      || error.message === "REF_SCOPE_MISMATCH"
      || error.message === "REF_TOOL_NOT_REPLAYABLE"
    )) {
      return JSON.stringify(
        {
          ok: false,
          error: {
            code: error.message,
            message: error.message === "REF_SCOPE_MISMATCH"
              ? `tool result ref is outside the current case or conversation: ${args.ref}`
              : `tool result ref is unavailable: ${args.ref}`,
            retryable: false,
            hint: "use read_file with explicit path instead",
          },
        },
        null,
        2,
      )
    }

    throw error
  }
}

const spec = getToolSpec("read_by_ref")

export const readByRefTool: AiToolDef<Record<string, unknown>, string> = {
  name: "read_by_ref",
  description: spec.function.description,
  parameters: spec.function.parameters,
  permissions: [],
  toolsets: ["general_chat"],
  execute: (args, context) => executeReadByRef(parseReadByRefArgs(args), context),
}
