const IMAGE_OCR_EXTENSION_VALUES = ["jpg", "jpeg", "png"]
const OCR_PATH_EXTENSION_VALUES = ["pdf", ...IMAGE_OCR_EXTENSION_VALUES]
// 真正能被 Rust preprocess_file → extract_office_text 解析的扩展名。
// 注意：.doc / .ppt / .wps 等旧版/私有格式后端没有解析器，由 isLegacyOfficeExtension
// 在入口处直接拦截并提示用户转换。
const NATIVE_PARSE_EXTENSION_VALUES = [
  "docx",
  "pptx",
  "xlsx",
  "xls",
  "odt",
  "ods",
  "odp",
]
const BATCH_OCR_CANDIDATE_EXTENSION_VALUES = ["pdf", "docx", ...IMAGE_OCR_EXTENSION_VALUES]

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

export function getDocumentReadExtension(filePath: string): string {
  const fileName = filePath.split(/[\\/]/).pop() ?? filePath
  const lastDot = fileName.lastIndexOf(".")
  return lastDot >= 0 ? fileName.slice(lastDot + 1).toLowerCase() : ""
}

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

  return trimmed
}
