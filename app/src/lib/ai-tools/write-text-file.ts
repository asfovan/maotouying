import { fileExists, readFile, writeCaseFile } from "@/commands/fs"
import { saveVersion } from "@/lib/draft-versions"
import { dirname, getFileName, joinPath, relativePath } from "@/lib/path-utils"
import {
  getUtf8ByteLength,
  normalizeTextLineEndings,
  sha256Text,
} from "@/lib/text-artifacts"
import type { AiToolDef } from "@/lib/ai-tools/registry"
import type { ToolExecutionOptions } from "@/lib/ai-tools/context"
import { getToolSpec } from "@/lib/ai-tools/definitions"
import {
  assertCreateDraftTarget,
  assertOverwriteDraftTarget,
  assertWithinCase,
  getCanonicalCaseRoot,
  refreshCaseFiles,
  resolveCaseTargetPath,
} from "@/lib/ai-tools/shared/case-paths"
import { getRequiredString, throwIfAborted } from "@/lib/ai-tools/shared/common"

const WRITE_TEXT_FILE_MAX_BYTES = 1024 * 1024

interface WriteTextFileArgs {
  path: string
  content: string
  mode: "create_draft" | "overwrite_draft"
  baseSha256?: string
  summary: string
}

function parseWriteTextFileArgs(args: Record<string, unknown>): WriteTextFileArgs {
  const mode = args.mode
  if (mode !== "create_draft" && mode !== "overwrite_draft") {
    throw new Error("工具参数 mode 必须是 create_draft 或 overwrite_draft")
  }

  const baseSha256 = typeof args.baseSha256 === "string" && args.baseSha256.trim()
    ? args.baseSha256.trim()
    : undefined

  return {
    path: getRequiredString(args, "path"),
    content: getRequiredString(args, "content"),
    mode,
    baseSha256,
    summary: typeof args.summary === "string" && args.summary.trim()
      ? args.summary.trim()
      : "AI 生成的文本产出物",
  }
}

function appendRandomHexSuffix(path: string): string {
  const random = new Uint8Array(4)
  crypto.getRandomValues(random)
  const suffix = [...random].map((byte) => byte.toString(16).padStart(2, "0")).join("")
  const fileName = getFileName(path)
  const extIndex = fileName.lastIndexOf(".")
  const directory = dirname(path)

  if (extIndex <= 0) {
    return joinPath(directory, `${fileName}-${suffix}`)
  }

  return joinPath(
    directory,
    `${fileName.slice(0, extIndex)}-${suffix}${fileName.slice(extIndex)}`,
  )
}

async function resolveCreateDraftOutputPath(
  inputPath: string,
  casePath: string,
): Promise<{ path: string; relative: string }> {
  const resolved = await resolveCaseTargetPath(inputPath, casePath, { defaultToDraft: true })
  assertCreateDraftTarget(resolved.relative)

  let targetPath = resolved.path
  for (let attempt = 0; attempt < 10 && await fileExists(targetPath); attempt += 1) {
    targetPath = appendRandomHexSuffix(resolved.path)
  }

  if (await fileExists(targetPath)) {
    throw new Error("无法生成不冲突的草稿文件名")
  }

  return {
    path: targetPath,
    relative: relativePath(resolved.caseRoot, targetPath) ?? targetPath,
  }
}

async function executeWriteTextFile(
  args: WriteTextFileArgs,
  casePath: string,
  options: ToolExecutionOptions = {},
): Promise<string> {
  const content = normalizeTextLineEndings(args.content)
  const bytesWritten = getUtf8ByteLength(content)
  if (bytesWritten > WRITE_TEXT_FILE_MAX_BYTES) {
    throw new Error("CONTENT_TOO_LARGE：write_text_file 内容超过 1 MB")
  }

  options.onProgress?.("正在准备写入文本产出物")
  throwIfAborted(options.signal)

  let outputPath: string
  let outputRelativePath: string

  if (args.mode === "create_draft") {
    const resolved = await resolveCreateDraftOutputPath(args.path, casePath)
    outputPath = resolved.path
    outputRelativePath = resolved.relative
  } else {
    if (!args.baseSha256) {
      throw new Error("工具参数 baseSha256 在 overwrite_draft 模式下必填")
    }

    const resolved = await assertWithinCase(args.path, casePath)
    const caseRoot = await getCanonicalCaseRoot(casePath)
    outputPath = resolved
    outputRelativePath = relativePath(caseRoot, resolved) ?? resolved
    assertOverwriteDraftTarget(outputRelativePath)

    const currentContent = await readFile(outputPath)
    const currentSha256 = await sha256Text(currentContent)
    if (currentSha256 !== args.baseSha256) {
      return JSON.stringify(
        {
          error: "STALE_BASE_HASH",
          message: "目标文件已被修改，请重新读取后再生成覆盖内容。",
          currentSha256,
          expectedSha256: args.baseSha256,
          path: outputPath,
        },
        null,
        2,
      )
    }

    await saveVersion(outputPath, "AI 覆盖前备份")
  }

  throwIfAborted(options.signal)
  options.onProgress?.(`正在写入：${getFileName(outputPath)}`)
  await writeCaseFile(casePath, outputPath, content, args.mode === "overwrite_draft")
  const sha256After = await sha256Text(content)
  await refreshCaseFiles(casePath)

  return JSON.stringify(
    {
      outputPath,
      relativePath: outputRelativePath,
      bytesWritten,
      sha256After,
      mode: args.mode,
      summary: args.summary,
    },
    null,
    2,
  )
}

const spec = getToolSpec("write_text_file")

export const writeTextFileTool: AiToolDef<Record<string, unknown>, string> = {
  name: "write_text_file",
  description: spec.function.description,
  parameters: spec.function.parameters,
  permissions: ["write_new_draft", "overwrite_draft"],
  toolsets: ["general_chat"],
  execute: (args, ctx) => executeWriteTextFile(parseWriteTextFileArgs(args), ctx.casePath, ctx),
}
