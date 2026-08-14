import { getPdfPageCount } from "@/commands/documents"
import { authorizeExternalPath, copyFile, fileExists, getFileFingerprint } from "@/commands/fs"
import { createAppError } from "@/lib/app-error"
import { joinPath } from "@/lib/path-utils"

function padDatePart(value: number) {
  return String(value).padStart(2, "0")
}

export function buildEvidencePdfExportBaseName(prefix: string, now = new Date()) {
  const date = [
    now.getFullYear(),
    padDatePart(now.getMonth() + 1),
    padDatePart(now.getDate()),
  ].join("-")
  const time = [
    padDatePart(now.getHours()),
    padDatePart(now.getMinutes()),
    padDatePart(now.getSeconds()),
  ].join("")

  return `${prefix}-${date}-${time}`
}

export function isEvidencePdfReusable(options: {
  previewNeedsRefresh: boolean
  cachedPages: number
  actualPages: number
}) {
  return (
    !options.previewNeedsRefresh
    && options.cachedPages > 0
    && options.actualPages === options.cachedPages
  )
}

export async function resolveEvidencePdfExportPath(casePath: string, baseName: string) {
  for (let index = 0; index < 100; index += 1) {
    const suffix = index === 0 ? "" : `-${index + 1}`
    const candidate = joinPath(casePath, "exports", `${baseName}${suffix}.pdf`)
    if (!(await fileExists(candidate))) {
      return candidate
    }
  }

  return joinPath(casePath, "exports", `${baseName}-${Date.now()}.pdf`)
}

export async function copyEvidencePdfVerified(options: {
  sourcePath: string
  destinationPath: string
  expectedPages: number
  documentLabel: string
}) {
  await authorizeExternalPath(options.destinationPath, "write")
  await copyFile(options.sourcePath, options.destinationPath)

  const [sourceFingerprint, destinationFingerprint, destinationPages] = await Promise.all([
    getFileFingerprint(options.sourcePath),
    getFileFingerprint(options.destinationPath),
    getPdfPageCount(options.destinationPath),
  ])

  if (
    sourceFingerprint.sizeBytes !== destinationFingerprint.sizeBytes
    || sourceFingerprint.sha256 !== destinationFingerprint.sha256
    || destinationPages !== options.expectedPages
  ) {
    throw createAppError("FILE_IO", `导出的“${options.documentLabel}”与当前最新文件不一致。`, {
      hint: "请重试；应用不会把本次导出标记为成功。",
    })
  }

  return destinationPages
}

export async function exportEvidencePdfToCaseExports(options: {
  casePath: string
  sourcePath: string
  expectedPages: number
  baseName: string
  documentLabel: string
}) {
  const destinationPath = await resolveEvidencePdfExportPath(options.casePath, options.baseName)
  const totalPages = await copyEvidencePdfVerified({
    sourcePath: options.sourcePath,
    destinationPath,
    expectedPages: options.expectedPages,
    documentLabel: options.documentLabel,
  })

  return {
    destinationPath,
    totalPages,
  }
}
