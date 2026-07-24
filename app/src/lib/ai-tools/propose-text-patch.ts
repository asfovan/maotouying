import { readFile } from "@/commands/fs"
import {
  applyTextReplacements,
  createUnifiedDiffPreview,
  sha256Text,
  type PatchOccurrence,
  type ReviewNote,
  type TextReplacement,
} from "@/lib/text-artifacts"
import { relativePath } from "@/lib/path-utils"
import { usePendingPatchStore } from "@/stores/pending-patch-store"
import type { AiToolDef } from "@/lib/ai-tools/registry"
import type { ToolExecutionOptions } from "@/lib/ai-tools/context"
import { getToolSpec } from "@/lib/ai-tools/definitions"
import { isTimelineEventsRelativePath } from "@/lib/timeline-config"
import {
  assertWithinCase,
  getCanonicalCaseRoot,
} from "@/lib/ai-tools/shared/case-paths"
import { getRequiredString, throwIfAborted } from "@/lib/ai-tools/shared/common"
import { assertPatchableTextPath } from "@/lib/text-file-policy"

interface ProposeTextPatchArgs {
  path: string
  baseSha256: string
  replacements: TextReplacement[]
  summary: string
  reviewNotes: ReviewNote[]
}

function parsePatchOccurrence(value: unknown): PatchOccurrence | undefined {
  if (value === undefined || value === null) {
    return undefined
  }
  if (value === "first" || value === "all") {
    return value
  }
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
    return value
  }
  throw new Error("工具参数 occurrence 必须是 first、all 或非负整数")
}

function parseTextReplacements(value: unknown): TextReplacement[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("工具参数 replacements 必须是非空数组")
  }

  return value.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`工具参数 replacements[${index}] 必须是对象`)
    }

    const replacement = item as Record<string, unknown>
    const original = getRequiredString(replacement, "original")
    const next = typeof replacement.replacement === "string" ? replacement.replacement : undefined
    if (typeof next !== "string") {
      throw new Error(`工具参数 replacements[${index}].replacement 缺失或无效`)
    }

    return {
      original,
      replacement: next,
      occurrence: parsePatchOccurrence(replacement.occurrence),
      reason: typeof replacement.reason === "string" ? replacement.reason.trim() : undefined,
    }
  })
}

function parseReviewNotes(value: unknown): ReviewNote[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value.flatMap((item): ReviewNote[] => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return []
    }

    const note = item as Record<string, unknown>
    const severity = note.severity
    const message = typeof note.message === "string" ? note.message.trim() : ""
    if (
      !message ||
      (severity !== "info" && severity !== "warn" && severity !== "need_review")
    ) {
      return []
    }

    return [{ severity, message }]
  })
}

function parseProposeTextPatchArgs(args: Record<string, unknown>): ProposeTextPatchArgs {
  return {
    path: getRequiredString(args, "path"),
    baseSha256: getRequiredString(args, "baseSha256"),
    replacements: parseTextReplacements(args.replacements),
    summary: typeof args.summary === "string" && args.summary.trim()
      ? args.summary.trim()
      : "AI 生成的文本补丁",
    reviewNotes: parseReviewNotes(args.reviewNotes),
  }
}

async function executeProposeTextPatch(
  args: ProposeTextPatchArgs,
  casePath: string,
  options: ToolExecutionOptions = {},
): Promise<string> {
  options.onProgress?.("正在准备文本补丁")
  const targetPath = await assertWithinCase(args.path, casePath)
  assertPatchableTextPath(targetPath)
  const caseRoot = await getCanonicalCaseRoot(casePath)
  const targetRelativePath = relativePath(caseRoot, targetPath) ?? targetPath
  if (isTimelineEventsRelativePath(targetRelativePath)) {
    throw new Error("PERMISSION_DENIED: 时间线事件 JSON 只能通过时间线工作流修改。")
  }

  throwIfAborted(options.signal)
  const currentContent = await readFile(targetPath)
  const currentSha256 = await sha256Text(currentContent)
  const baseSha256 = args.baseSha256 === "auto" ? currentSha256 : args.baseSha256
  if (currentSha256 !== baseSha256) {
    return JSON.stringify(
      {
        error: "STALE_BASE_HASH",
        message: "目标文件已被修改，请重新读取后再生成补丁。",
        currentSha256,
        expectedSha256: baseSha256,
        path: targetPath,
      },
      null,
      2,
    )
  }

  const dryRun = applyTextReplacements(currentContent, args.replacements)
  if (dryRun.text === currentContent) {
    return JSON.stringify(
      {
        error: "NO_EFFECTIVE_REPLACEMENTS",
        message: "没有任何替换成功，请重新读取文件并调整 original / occurrence。",
        path: targetPath,
        replacementsApplied: dryRun.replacementsApplied,
        replacementsFailed: dryRun.replacementsFailed,
      },
      null,
      2,
    )
  }

  const diff = createUnifiedDiffPreview(targetRelativePath, currentContent, dryRun.text)
  const patchId = usePendingPatchStore.getState().addPendingPatch({
    casePath,
    conversationId: options.conversationId ?? "unknown",
    messageId: options.messageId ?? "unknown",
    path: targetPath,
    baseSha256,
    replacements: args.replacements,
    summary: args.summary,
    reviewNotes: args.reviewNotes,
    diffPreview: diff.diffPreview,
  })

  return JSON.stringify(
    {
      patchId,
      path: targetPath,
      relativePath: targetRelativePath,
      replacementsApplied: dryRun.replacementsApplied,
      replacementsFailed: dryRun.replacementsFailed,
      diffPreview: diff.diffPreview,
      diffTotalLines: diff.diffTotalLines,
      diffOmittedLines: diff.diffOmittedLines,
      summary: args.summary,
      reviewNotes: args.reviewNotes,
      status: "pending",
    },
    null,
    2,
  )
}

const spec = getToolSpec("propose_text_patch")

export const proposeTextPatchTool: AiToolDef<Record<string, unknown>, string> = {
  name: "propose_text_patch",
  description: spec.function.description,
  parameters: spec.function.parameters,
  permissions: ["overwrite_draft"],
  toolsets: ["general_chat"],
  execute: (args, ctx) => executeProposeTextPatch(parseProposeTextPatchArgs(args), ctx.casePath, ctx),
}
