import contractSnapshots from "../../contract-snapshots.json"
import { convertHtmlTablesToMarkdown } from "@/lib/html-table-to-markdown"
import { getFileExtension } from "@/lib/path-utils"

const IMAGE_OCR_EXTENSION_VALUES = contractSnapshots.extensions.ocrImages
const OCR_PATH_EXTENSION_VALUES = ["pdf", ...IMAGE_OCR_EXTENSION_VALUES]
// 真正能被 Rust preprocess_file → extract_office_text 解析的扩展名。
// 注意：.doc / .ppt / .wps 等旧版/私有格式后端没有解析器，由 isLegacyOfficeExtension
// 在入口处直接拦截并提示用户转换。
const NATIVE_PARSE_EXTENSION_VALUES = contractSnapshots.extensions.nativeParse
const BATCH_OCR_CANDIDATE_EXTENSION_VALUES = contractSnapshots.extensions.ocrSource

const EXTRACTION_PLACEHOLDERS = new Set([
  "[Could not extract structured text from DOCX]",
  "[Unsupported format]",
  "[Could not extract text from this file]",
  "[Could not extract data from spreadsheet]",
  "（扫描件，需要 OCR 才能提取文字）",
])

export const IMAGE_OCR_EXTENSIONS = new Set(IMAGE_OCR_EXTENSION_VALUES)
export const OCR_PATH_EXTENSIONS = new Set(OCR_PATH_EXTENSION_VALUES)
export const NATIVE_PARSE_EXTENSIONS = new Set(NATIVE_PARSE_EXTENSION_VALUES)
export const BATCH_OCR_CANDIDATE_EXTENSIONS = new Set(BATCH_OCR_CANDIDATE_EXTENSION_VALUES)
export const UNIFIED_DOCUMENT_READ_EXTENSIONS = new Set([
  ...OCR_PATH_EXTENSION_VALUES,
  ...NATIVE_PARSE_EXTENSION_VALUES,
])

export const getDocumentReadExtension = getFileExtension

export function isImageOcrExtension(extension: string): boolean {
  return IMAGE_OCR_EXTENSIONS.has(extension.toLowerCase())
}

export function isOcrPathExtension(extension: string): boolean {
  return OCR_PATH_EXTENSIONS.has(extension.toLowerCase())
}

export function isNativeParseExtension(extension: string): boolean {
  return NATIVE_PARSE_EXTENSIONS.has(extension.toLowerCase())
}

export function isUnifiedDocumentReadExtension(extension: string): boolean {
  return UNIFIED_DOCUMENT_READ_EXTENSIONS.has(extension.toLowerCase())
}

export function normalizeExtractedDocumentText(
  text: string,
  emptyTextFallback?: string,
): string {
  const trimmed = text.trim()
  if (!trimmed || trimmed === "no preprocessing needed" || EXTRACTION_PLACEHOLDERS.has(trimmed)) {
    return emptyTextFallback?.trim() ?? ""
  }

  // OCR 对票据、送达回证这类版面会输出 HTML 表格，而两个 Markdown 渲染器
  // 都未启用 raw HTML——不转换的话表格既渲染不出来，又会以超长单行撑破布局。
  // 放在这个统一入口，native 解析与 OCR 两条提取路径都能落到干净的 Markdown。
  return convertHtmlTablesToMarkdown(trimmed)
}
