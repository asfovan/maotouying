import { relativePath, resolvePath } from "@/lib/path-utils"

const EXTRACTION_EXTENSIONS = new Set(["pdf", "docx", "jpg", "jpeg", "png"])

export function supportsFilePreviewExtraction(filePath: string): boolean {
  const extension = filePath.split(".").pop()?.toLowerCase() ?? ""
  return EXTRACTION_EXTENSIONS.has(extension)
}

function normalizePathForCaseComparison(path: string, windowsPath: boolean): string {
  const normalized = resolvePath(path).replace(/\/+$/, "")
  return windowsPath ? normalized.toLowerCase() : normalized
}

export function shouldShowFilePreviewExtraction(
  filePath: string,
  casePath?: string,
): boolean {
  if (!supportsFilePreviewExtraction(filePath)) {
    return false
  }

  if (!casePath) {
    return true
  }

  const windowsPath = /^(?:[a-z]:[\\/]|\\\\|\/\/)/i.test(casePath)
  const normalizedCasePath = normalizePathForCaseComparison(casePath, windowsPath)
  const normalizedFilePath = normalizePathForCaseComparison(filePath, windowsPath)
  const relativeFilePath = relativePath(normalizedCasePath, normalizedFilePath)

  return relativeFilePath === null
    || (relativeFilePath !== "exports" && !relativeFilePath.startsWith("exports/"))
}
