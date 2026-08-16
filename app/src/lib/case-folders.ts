import type { CaseFolderInfo } from "@/types/case"
import { normalizePath } from "@/lib/path-utils"

interface CaseFolderSelectionContent {
  description: string
  notice?: string
}

export const CASE_FOLDER_MAP: Record<string, CaseFolderInfo> = {
  materials: {
    relativePath: "materials",
    name: "原始材料",
    description: "案件原始材料，建议导入后不再改动",
    editable: false,
    creatable: false,
  },
  evidence: {
    relativePath: "evidence",
    name: "证据材料",
    description: "证据册原始材料（PDF、图片等），按证据编号整理后装订成证据册正文",
    editable: false,
    creatable: false,
  },
  timeline: {
    relativePath: "timeline",
    name: "时间线文件",
    description: "用于提取和更新时间线的案件材料副本",
    editable: false,
    creatable: false,
  },
  drafts: {
    relativePath: "drafts",
    name: "草稿",
    description: "AI 生成的草稿与律师的修改稿（可编辑）",
    editable: true,
    creatable: true,
  },
  notes: {
    relativePath: "notes",
    name: "笔记",
    description: "AI 生成的笔记：摘要、时间线、分析（可编辑）",
    editable: true,
    creatable: true,
  },
  exports: {
    relativePath: "exports",
    name: "导出",
    description: "交付成品（终稿 / 导出文件）",
    editable: false,
    creatable: false,
  },
}

const CASE_FOLDER_SELECTION_MESSAGES: Record<string, CaseFolderSelectionContent> = {
  materials: {
    description: "案件原始材料导入目录，建议导入后不再改动。",
    notice: "系统内置目录，请不要删除",
  },
  evidence: {
    description: "证据册所需的原始材料，如 PDF、图片，最终按编号顺序装订成证据册正文。",
    notice: "系统内置目录，请不要删除",
  },
  timeline: {
    description: "用于生成和更新时间线的材料副本；已有时间线不会因删除文件自动消失。",
    notice: "系统内置目录，请不要删除",
  },
  drafts: {
    description: "AI助手 生成的草稿与律师的修改稿（可编辑）。",
    notice: "系统内置目录，请不要删除",
  },
  notes: {
    description: "AI助手 生成的笔记：摘要、时间线、分析（可编辑）。",
    notice: "系统内置目录，请不要删除",
  },
  exports: {
    description: "交付成品（终稿 / 导出文件）。",
    notice: "系统内置目录，请不要删除",
  },
}

const CASE_FOLDER_INFOS = Object.values(CASE_FOLDER_MAP).sort(
  (a, b) => b.relativePath.length - a.relativePath.length,
)

const OCR_PREPROCESSING_EXCLUDED_CASE_FOLDERS = new Set(["drafts", "exports", "notes"])

export function getCaseFolderInfo(relativeCasePath: string | null | undefined): CaseFolderInfo | null {
  if (!relativeCasePath) {
    return null
  }

  const normalized = normalizePath(relativeCasePath).replace(/^\/+|\/+$/g, "")
  return CASE_FOLDER_MAP[normalized] ?? null
}

export function isOcrPreprocessingCasePathAllowed(
  relativeCasePath: string | null | undefined,
): boolean {
  if (relativeCasePath === null || relativeCasePath === undefined) {
    return false
  }
  const folderInfo = matchCaseFolderInfo(relativeCasePath)
  return !folderInfo || !OCR_PREPROCESSING_EXCLUDED_CASE_FOLDERS.has(folderInfo.relativePath)
}

export function getCaseFolderSelectionMessage(
  relativeCasePath: string | null | undefined,
): CaseFolderSelectionContent | null {
  if (!relativeCasePath) {
    return null
  }

  const normalized = normalizePath(relativeCasePath).replace(/^\/+|\/+$/g, "")
  return CASE_FOLDER_SELECTION_MESSAGES[normalized] ?? null
}

export function matchCaseFolderInfo(relativeCasePath: string | null | undefined): CaseFolderInfo | null {
  if (!relativeCasePath) {
    return null
  }

  const normalized = normalizePath(relativeCasePath).replace(/^\/+|\/+$/g, "")
  return (
    CASE_FOLDER_INFOS.find(
      (folder) =>
        normalized === folder.relativePath ||
        normalized.startsWith(`${folder.relativePath}/`),
    ) ?? null
  )
}
