import contractSnapshots from "../../contract-snapshots.json"

export type BaiduOcrMode = "document_parse" | "accurate_basic" | "office_document"

export interface BaiduOcrSettings {
  apiKey: string
  secretKey: string
  mode: BaiduOcrMode
}

export const DEFAULT_BAIDU_OCR_MODE: BaiduOcrMode = "document_parse"

function formatMebibyteLimit(maxBytes: number): string {
  return `${maxBytes / (1024 * 1024)} MB`
}

const documentParseMaxBytes = contractSnapshots.baiduOcrModes[0].maxBytes
const accurateBasicMaxBytes = contractSnapshots.baiduOcrModes[1].maxBytes
const officeDocumentMaxBytes = contractSnapshots.baiduOcrModes[2].maxBytes

export const BAIDU_OCR_MODES: ReadonlyArray<{
  id: BaiduOcrMode
  label: string
  description: string
  maxBytes: number
}> = [
  {
    id: "document_parse",
    label: "文档解析",
    description: `支持 PDF、DOCX 和图片，保留 Markdown、表格与版面结构；单文件最大 ${formatMebibyteLimit(documentParseMaxBytes)}。`,
    maxBytes: documentParseMaxBytes,
  },
  {
    id: "accurate_basic",
    label: "通用文字识别（高精度版）",
    description: `同步按页识别，成本较低，主要输出纯文本和段落；单张图片最大 ${formatMebibyteLimit(accurateBasicMaxBytes)}。`,
    maxBytes: accurateBasicMaxBytes,
  },
  {
    id: "office_document",
    label: "办公文档识别",
    description: `同步按页识别标题、表格、印章等办公文档版面；单文件最大 ${formatMebibyteLimit(officeDocumentMaxBytes)}。`,
    maxBytes: officeDocumentMaxBytes,
  },
]

export const DEFAULT_BAIDU_OCR_SETTINGS: BaiduOcrSettings = {
  apiKey: "",
  secretKey: "",
  mode: DEFAULT_BAIDU_OCR_MODE,
}

export function isBaiduOcrMode(value: unknown): value is BaiduOcrMode {
  return BAIDU_OCR_MODES.some((mode) => mode.id === value)
}

export function normalizeBaiduOcrSettings(raw: unknown): BaiduOcrSettings {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_BAIDU_OCR_SETTINGS }
  }

  const candidate = raw as Partial<Record<keyof BaiduOcrSettings, unknown>>
  return {
    apiKey: typeof candidate.apiKey === "string" ? candidate.apiKey : "",
    secretKey: typeof candidate.secretKey === "string" ? candidate.secretKey : "",
    mode: isBaiduOcrMode(candidate.mode) ? candidate.mode : DEFAULT_BAIDU_OCR_MODE,
  }
}

export function getBaiduOcrModeLabel(mode: BaiduOcrMode): string {
  return BAIDU_OCR_MODES.find((option) => option.id === mode)?.label ?? "文档解析"
}

export function getBaiduOcrBackendId(mode: BaiduOcrMode): string {
  return `baidu:${mode}`
}

export function getBaiduOcrCompatibilityBackendId(mode: BaiduOcrMode): string | null {
  return mode === "document_parse" ? null : `baidu:${mode}+document_parse`
}
