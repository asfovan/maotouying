import { getFileName, joinPath, normalizePath, relativePath } from "@/lib/path-utils"

export const DOCUMENT_DRAFT_PREFIX = "整理 - "
export const LEGACY_DOCUMENT_SIDECAR_PREFIX = DOCUMENT_DRAFT_PREFIX
const INVALID_FILENAME_CHARS = /[\\/:*?"<>|]/g

function sanitizeDocumentDraftBaseName(fileName: string): string {
  return fileName
    .replace(INVALID_FILENAME_CHARS, "-")
    .replace(/[ ]+$/g, "")
    .trim()
}

export function buildDocumentDraftPath(
  casePath: string,
  filePath: string,
  duplicateIndex = 0,
): string {
  const normalized = normalizePath(filePath)
  const sourceRelativePath = relativePath(casePath, normalized) ?? getFileName(normalized)
  const sourceSegments = normalizePath(sourceRelativePath)
    .split("/")
    .filter((segment) => segment && segment !== "." && segment !== "..")
    .map(sanitizeDocumentDraftBaseName)
    .filter(Boolean)
  const draftBaseName = sanitizeDocumentDraftBaseName(getFileName(normalized)) || "未命名文件"
  const sourceDirectories = sourceSegments.slice(0, -1)
  const numberedName =
    duplicateIndex > 0
      ? `${DOCUMENT_DRAFT_PREFIX}${draftBaseName} (${duplicateIndex + 1}).md`
      : `${DOCUMENT_DRAFT_PREFIX}${draftBaseName}.md`

  return joinPath(casePath, "drafts", "整理稿", ...sourceDirectories, numberedName)
}

export function buildDocumentDraftMetadataPath(casePath: string, filePath: string): string {
  const normalized = normalizePath(filePath)
  const sourceRelativePath = relativePath(casePath, normalized) ?? getFileName(normalized)
  const safeSegments = normalizePath(sourceRelativePath)
    .split("/")
    .filter((segment) => segment && segment !== "." && segment !== "..")
    .map(sanitizeDocumentDraftBaseName)
    .filter(Boolean)
  const fallback = sanitizeDocumentDraftBaseName(getFileName(normalized)) || "未命名文件"
  const finalSegments = safeSegments.length > 0 ? safeSegments : [fallback]
  const fileName = finalSegments.pop() ?? fallback
  return joinPath(
    casePath,
    ".zhenguo",
    "organized-drafts",
    ...finalSegments,
    `${fileName}.json`,
  )
}

export const buildOcrDraftPath = buildDocumentDraftPath

export function buildLegacyDocumentSidecarPath(filePath: string): string {
  const normalized = normalizePath(filePath)
  const fileName = getFileName(normalized)
  const lastSlashIndex = normalized.lastIndexOf("/")
  const directory = lastSlashIndex >= 0 ? normalized.slice(0, lastSlashIndex) : ""
  const sidecarName = `${LEGACY_DOCUMENT_SIDECAR_PREFIX}${fileName}.md`
  return directory ? `${directory}/${sidecarName}` : sidecarName
}
