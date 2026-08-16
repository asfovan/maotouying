import type { AiToolContext, AiToolReference } from "@/lib/ai-tools/context"
import { assertWithinCase } from "@/lib/ai-tools/shared/case-paths"

export const REFERENCE_SCOPE_DENIED = "REFERENCE_SCOPE_DENIED"

const UNRESTRICTED_TOOLS = new Set([
  "web_search",
  "write_text_file",
  "write_docx_file",
  "read_memory",
  "write_memory",
])

const FILE_TARGET_TOOLS = new Set([
  "read_file",
  "propose_text_patch",
  "run_document_desensitization",
  "run_contract_review",
])

const DIRECTORY_TARGET_TOOLS = new Set([
  "list_directory",
  "search_in_directory",
])

type ReferenceAccessKind = "file" | "directory"

function buildDeniedResult(reason: string): string {
  return JSON.stringify(
    {
      ok: false,
      error: {
        code: REFERENCE_SCOPE_DENIED,
        message: `当前引用是本轮读取案件材料的唯一范围，已拒绝${reason}。`,
        retryable: false,
        hint: "请仅使用当前引用范围；如需读取其他材料或进行全案分析，请先移除当前引用后再试。",
      },
    },
    null,
    2,
  )
}

async function resolveReferences(
  references: readonly AiToolReference[],
  casePath: string,
): Promise<Array<AiToolReference & { canonicalPath: string }>> {
  return Promise.all(
    references.map(async (reference) => ({
      ...reference,
      canonicalPath: await assertWithinCase(reference.path, casePath),
    })),
  )
}

function isWithinDirectory(path: string, directory: string): boolean {
  return path === directory || path.startsWith(`${directory}/`)
}

async function validatePathAccess(
  rawPath: unknown,
  accessKind: ReferenceAccessKind,
  context: AiToolContext,
): Promise<string | null> {
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    return null
  }

  try {
    const targetPath = await assertWithinCase(rawPath, context.casePath)
    const references = await resolveReferences(context.mentionedFiles ?? [], context.casePath)
    const allowed = references.some((reference) => {
      if (reference.kind === "file") {
        return accessKind === "file" && targetPath === reference.canonicalPath
      }
      return isWithinDirectory(targetPath, reference.canonicalPath)
    })

    return allowed ? null : buildDeniedResult(`访问未引用路径 ${rawPath}`)
  } catch {
    return buildDeniedResult(`访问未引用或无效路径 ${rawPath}`)
  }
}

export async function getReferenceScopeDenial(
  toolName: string,
  args: Record<string, unknown>,
  context: AiToolContext,
): Promise<string | null> {
  if (!context.mentionedFiles?.length || UNRESTRICTED_TOOLS.has(toolName)) {
    return null
  }

  if (toolName === "read_by_ref") {
    return buildDeniedResult("恢复历史文件读取结果")
  }

  if (FILE_TARGET_TOOLS.has(toolName)) {
    return validatePathAccess(args.path, "file", context)
  }

  if (DIRECTORY_TARGET_TOOLS.has(toolName)) {
    return validatePathAccess(args.path, "directory", context)
  }

  if (toolName === "run_timeline_extraction") {
    if (args.scope === "case") {
      return buildDeniedResult("进行全案时间线提取")
    }
    if (args.scope === "file") {
      return validatePathAccess(args.path, "file", context)
    }
    return null
  }

  if (toolName === "run_batch_analysis") {
    if (typeof args.resume_task_id === "string" && args.resume_task_id.trim()) {
      const requestedPlanId = typeof args.folder_plan_id === "string"
        ? args.folder_plan_id.trim()
        : ""
      if (context.folderSkillPlan && requestedPlanId === context.folderSkillPlan.planId) {
        return validatePathAccess(context.folderSkillPlan.targetDirectory, "directory", context)
      }
      // A file-scoped checkpoint is not a historical scope escape when the
      // request remains explicitly bound to the currently referenced file.
      // run_batch_analysis validates the trusted checkpoint scope/path again
      // after loading it, so a taskId for another file cannot bypass this gate.
      if (args.scope === "file") {
        if (typeof args.path !== "string" || !args.path.trim()) {
          return buildDeniedResult("恢复未绑定到当前引用文件的批量分析")
        }
        return validatePathAccess(args.path, "file", context)
      }
      return buildDeniedResult("恢复历史全案或目录批量分析")
    }
    if (args.scope === "case") {
      return buildDeniedResult("进行全案批量分析")
    }
    if (args.scope === "directory") {
      return validatePathAccess(args.path, "directory", context)
    }
    if (args.scope === "file") {
      return validatePathAccess(args.path, "file", context)
    }
    return buildDeniedResult("进行未限定到引用文件或目录的批量分析")
  }

  return buildDeniedResult(`调用未声明引用边界的案件工具 ${toolName}`)
}
