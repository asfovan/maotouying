import { fileExists, writeCaseFileBytes } from "@/commands/fs"
import { docxBytesToBase64, htmlToDocxBytes } from "@/lib/draft-export-docx"
import { markdownToHtml } from "@/lib/draft-markdown-bridge"
import { dirname, getFileName, joinPath, relativePath } from "@/lib/path-utils"
import { getUtf8ByteLength } from "@/lib/text-artifacts"
import type { AiToolDef } from "@/lib/ai-tools/registry"
import type { ToolExecutionOptions } from "@/lib/ai-tools/context"
import { getToolSpec } from "@/lib/ai-tools/definitions"
import {
  assertCreateDraftTarget,
  refreshCaseFiles,
  resolveCaseTargetPath,
} from "@/lib/ai-tools/shared/case-paths"
import { getRequiredString, throwIfAborted } from "@/lib/ai-tools/shared/common"

const WRITE_DOCX_MAX_MARKDOWN_BYTES = 1024 * 1024

interface WriteDocxFileArgs {
  path: string
  markdown: string
  summary: string
}

function parseWriteDocxFileArgs(args: Record<string, unknown>): WriteDocxFileArgs {
  return {
    path: getRequiredString(args, "path"),
    markdown: getRequiredString(args, "markdown"),
    summary: typeof args.summary === "string" && args.summary.trim()
      ? args.summary.trim()
      : "AI 生成的 docx 产出物",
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

function ensureDocxExtension(path: string): string {
  return path.toLowerCase().endsWith(".docx") ? path : `${path}.docx`
}

async function resolveOutputPath(
  inputPath: string,
  casePath: string,
): Promise<{ path: string; relative: string }> {
  const resolved = await resolveCaseTargetPath(
    ensureDocxExtension(inputPath),
    casePath,
    { defaultToDraft: true },
  )
  assertCreateDraftTarget(resolved.relative)

  let targetPath = resolved.path
  for (let attempt = 0; attempt < 10 && (await fileExists(targetPath)); attempt += 1) {
    targetPath = appendRandomHexSuffix(resolved.path)
  }

  if (await fileExists(targetPath)) {
    throw new Error("无法生成不冲突的 docx 文件名")
  }

  return {
    path: targetPath,
    relative: relativePath(resolved.caseRoot, targetPath) ?? targetPath,
  }
}

async function executeWriteDocxFile(
  args: WriteDocxFileArgs,
  casePath: string,
  options: ToolExecutionOptions = {},
): Promise<string> {
  const markdownBytes = getUtf8ByteLength(args.markdown)
  if (markdownBytes > WRITE_DOCX_MAX_MARKDOWN_BYTES) {
    throw new Error("CONTENT_TOO_LARGE：write_docx_file markdown 内容超过 1 MB")
  }

  options.onProgress?.("正在准备 docx 产出物")
  throwIfAborted(options.signal)

  const resolved = await resolveOutputPath(args.path, casePath)

  options.onProgress?.("markdown → HTML")
  const html = await markdownToHtml(args.markdown)
  throwIfAborted(options.signal)

  options.onProgress?.("HTML → docx")
  const bytes = await htmlToDocxBytes(html)
  throwIfAborted(options.signal)

  options.onProgress?.(`正在写入：${getFileName(resolved.path)}`)
  await writeCaseFileBytes(casePath, resolved.path, docxBytesToBase64(bytes))
  await refreshCaseFiles(casePath)

  return JSON.stringify(
    {
      outputPath: resolved.path,
      relativePath: resolved.relative,
      bytesWritten: bytes.byteLength,
      summary: args.summary,
    },
    null,
    2,
  )
}

const spec = getToolSpec("write_docx_file")

export const writeDocxFileTool: AiToolDef<Record<string, unknown>, string> = {
  name: "write_docx_file",
  description: spec.function.description,
  parameters: spec.function.parameters,
  permissions: ["write_new_draft"],
  toolsets: ["general_chat"],
  execute: (args, ctx) =>
    executeWriteDocxFile(parseWriteDocxFileArgs(args), ctx.casePath, ctx),
}
