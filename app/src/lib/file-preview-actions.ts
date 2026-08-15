import contractSnapshots from "../../contract-snapshots.json"
import { getFileExtension, relativePath, resolvePath } from "@/lib/path-utils"

const EXTRACTION_EXTENSIONS = new Set(contractSnapshots.extensions.ocrSource)

export function supportsFilePreviewExtraction(filePath: string): boolean {
  const extension = getFileExtension(filePath)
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

export function getFilePreviewExtractionAction(hasOrganizedDraft: boolean): {
  label: "提取正文" | "重新提取"
  reuseExisting: boolean
} {
  return hasOrganizedDraft
    ? { label: "重新提取", reuseExisting: false }
    : { label: "提取正文", reuseExisting: true }
}
