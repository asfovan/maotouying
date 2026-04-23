import { getFileName, normalizePath } from "@/lib/path-utils"

export function formatEvidenceReference(filePath: string) {
  return normalizePath(filePath).replace(/^evidence\//, "")
}

export function formatEvidenceReferences(filePaths: string[], separator = "、") {
  return filePaths.map(formatEvidenceReference).filter(Boolean).join(separator)
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function buildEvidenceFileVariants(filePaths: string[]) {
  return Array.from(
    new Set(
      filePaths.flatMap((filePath) => {
        const normalized = normalizePath(filePath)
        const reference = formatEvidenceReference(filePath)
        const fileName = getFileName(filePath)
        return [normalized, reference, fileName].filter(Boolean)
      }),
    ),
  )
}

export function stripEvidenceFileNames(content: string, filePaths: string[]) {
  const original = content.trim()
  if (!original || filePaths.length === 0) {
    return original
  }

  let next = original

  for (const variant of buildEvidenceFileVariants(filePaths)) {
    const escaped = escapeRegExp(variant)
    next = next.replace(new RegExp(`[“”"'《》「」『』]?${escaped}[“”"'《》「」『』]?`, "g"), "")
  }

  next = next
    .replace(/(?:文件(?:名|路径)?|图片|截图|材料)[：:]\s*(?=[，,；;。.\s]|$)/g, "")
    .replace(/（\s*）/g, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([，,；;。！？：:])\s*/g, "$1")
    .replace(/[，,；;。！？：:\s-]+$/g, "")
    .replace(/^[，,；;。！？：:\s-]+/g, "")
    .trim()

  return next || original
}
