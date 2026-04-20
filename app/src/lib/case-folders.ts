import type { CaseFolderInfo, MaterialCategory } from "@/types/case"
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
  "materials/contracts": {
    relativePath: "materials/contracts",
    name: "合同",
    description: "合同与协议文件（正本、补充协议、合同附件等）",
    editable: false,
    creatable: false,
  },
  "materials/evidence": {
    relativePath: "materials/evidence",
    name: "证据",
    description: "证据材料（图片、视频、电子文档、书证等）",
    editable: false,
    creatable: false,
  },
  "materials/correspondence": {
    relativePath: "materials/correspondence",
    name: "往来文书",
    description: "信函、邮件、通知、催告函等往来文件",
    editable: false,
    creatable: false,
  },
  "materials/other": {
    relativePath: "materials/other",
    name: "其他",
    description: "不属于以上分类的材料",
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
  "materials/contracts": {
    description: "合同与协议文件（正本、补充协议、合同附件等）。",
    notice: "系统内置目录，请不要删除",
  },
  "materials/evidence": {
    description: "证据材料（图片、视频、电子文档、书证等）。",
    notice: "系统内置目录，请不要删除",
  },
  "materials/correspondence": {
    description: "信函、邮件、通知、催告函等往来文件。",
    notice: "系统内置目录，请不要删除",
  },
  "materials/other": {
    description: "不属于以上分类的材料。",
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

export const MATERIAL_CATEGORY_DIRECTORIES: MaterialCategory[] = [
  "contracts",
  "evidence",
  "correspondence",
  "other",
]

export const MATERIAL_CATEGORIES: Array<{
  value: MaterialCategory
  label: string
  description: string
}> = [
  { value: "contracts", label: "合同", description: "合同与协议" },
  { value: "evidence", label: "证据", description: "证据材料" },
  { value: "correspondence", label: "往来文书", description: "信函、邮件、通知" },
  { value: "other", label: "其他", description: "其他材料" },
]

const CASE_FOLDER_INFOS = Object.values(CASE_FOLDER_MAP).sort(
  (a, b) => b.relativePath.length - a.relativePath.length,
)

export function getCaseFolderInfo(relativeCasePath: string | null | undefined): CaseFolderInfo | null {
  if (!relativeCasePath) {
    return null
  }

  const normalized = normalizePath(relativeCasePath).replace(/^\/+|\/+$/g, "")
  return CASE_FOLDER_MAP[normalized] ?? null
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
