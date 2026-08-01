/**
 * 应用错误分类层。
 *
 * 用途：把所有抛到 UI 的错误归到一组有限类别，让用户看到的不是
 * 「DOC 原生解析未提取到可读文本」这种技术消息，而是按"用户能采取的下一步"
 * 组织的「标题 + 详情 + 建议」。
 *
 * 约定：Rust 侧用 `CODE: 描述` 前缀（例如 `UNSUPPORTED_FORMAT: 暂不支持 .doc`）；
 * 前端 throw 直接使用 createAppError；toAppError 兜底兼容历史字符串。
 */

import { API_ERROR_MESSAGES } from "@/lib/api-client"
import { sanitizeWindowsVerbatimPaths } from "@/lib/path-utils"

export type AppErrorCode =
  | "UNSUPPORTED_FORMAT"
  | "MISSING_CONFIG"
  | "INPUT_TOO_HEAVY"
  | "UPSTREAM_FAILURE"
  | "FILE_NOT_FOUND"
  | "PERMISSION_DENIED"
  | "MEMBERSHIP_REQUIRED"
  | "FILE_EXISTS"
  | "FILE_CONFLICT"
  | "JSON_PARSE"
  | "INVALID_CASE_NAME"
  | "PATH_OUT_OF_CASE"
  | "FILE_IO"
  | "ABORTED"
  | "UNKNOWN"

export interface AppError {
  code: AppErrorCode
  /** 简短标题，UI 加粗显示。例如「不支持的文件格式」 */
  title: string
  /** 详细说明，告诉用户具体发生了什么 */
  detail: string
  /** 行动建议，告诉用户下一步该做什么。可选 */
  hint?: string
  /** 原始错误对象，便于调试和日志 */
  cause?: unknown
  /** 设为 true 时 showErrorToast 不会弹 toast,只把错误回传给调用方做下游控制流。
   *  适用于"错误信息由 LLM 用自然语言转述给用户"等场景。 */
  silent?: boolean
}

const DEFAULT_TITLES: Record<AppErrorCode, string> = {
  UNSUPPORTED_FORMAT: "不支持的文件格式",
  MISSING_CONFIG: "需要先完成设置",
  INPUT_TOO_HEAVY: "任务过重",
  UPSTREAM_FAILURE: "外部服务暂时不可用",
  FILE_NOT_FOUND: "文件不存在",
  PERMISSION_DENIED: "没有文件权限",
  MEMBERSHIP_REQUIRED: "需要猫头鹰会员",
  FILE_EXISTS: "目标已存在",
  FILE_CONFLICT: "文件已在外部修改",
  JSON_PARSE: "案件数据已损坏",
  INVALID_CASE_NAME: "案件名称无效",
  PATH_OUT_OF_CASE: "路径超出案件范围",
  FILE_IO: "文件读取失败",
  ABORTED: "已取消",
  UNKNOWN: "操作失败",
}

const ERROR_CODE_PREFIX_PATTERN = /^([A-Z_][A-Z0-9_]{2,})\s*[:：]\s*(.*)$/s
const KNOWN_CODES: Set<AppErrorCode> = new Set([
  "UNSUPPORTED_FORMAT",
  "MISSING_CONFIG",
  "INPUT_TOO_HEAVY",
  "UPSTREAM_FAILURE",
  "FILE_NOT_FOUND",
  "PERMISSION_DENIED",
  "MEMBERSHIP_REQUIRED",
  "FILE_EXISTS",
  "FILE_CONFLICT",
  "JSON_PARSE",
  "INVALID_CASE_NAME",
  "PATH_OUT_OF_CASE",
  "FILE_IO",
  "ABORTED",
  "UNKNOWN",
])

const ABORT_SIGNATURES = ["aborted", "aborterror", "user aborted", "操作已取消", "操作已取消。"]

export function createAppError(
  code: AppErrorCode,
  detail: string,
  options?: { title?: string; hint?: string; cause?: unknown; silent?: boolean },
): Error & AppError {
  const error = new Error(`${code}: ${detail}`) as Error & AppError
  error.name = "AppError"
  error.code = code
  error.title = options?.title ?? DEFAULT_TITLES[code]
  error.detail = detail
  if (options?.hint !== undefined) error.hint = options.hint
  if (options?.cause !== undefined) error.cause = options.cause
  if (options?.silent !== undefined) error.silent = options.silent
  return error
}

export function isAppError(value: unknown): value is AppError {
  if (!value || typeof value !== "object") return false
  const candidate = value as Partial<AppError>
  return (
    typeof candidate.code === "string" &&
    KNOWN_CODES.has(candidate.code as AppErrorCode) &&
    typeof candidate.title === "string" &&
    typeof candidate.detail === "string"
  )
}

/**
 * 把任意错误（Error / 字符串 / unknown）归一化成 AppError。
 *
 * 优先级：
 *   1. 已经是 AppError 直接返回
 *   2. 消息匹配 `CODE: ...` 前缀
 *   3. 按消息特征模糊匹配（兼容历史代码）
 *   4. 兜底为 UNKNOWN
 */
export function toAppError(error: unknown): AppError {
  if (isAppError(error)) {
    const sanitizedDetail = sanitizeWindowsVerbatimPaths(error.detail)
    return sanitizedDetail === error.detail
      ? error
      : { ...error, detail: sanitizedDetail }
  }

  const rawMessage = sanitizeWindowsVerbatimPaths(extractMessage(error))

  // ApiError（账号/付费/认证后端）有结构化 code，可以单独分类。
  const apiClassified = classifyApiError(error)
  if (apiClassified) return apiClassified

  if (matchesAbort(rawMessage, error)) {
    return {
      code: "ABORTED",
      title: DEFAULT_TITLES.ABORTED,
      detail: "操作已取消。",
      cause: error,
    }
  }

  const prefixMatch = ERROR_CODE_PREFIX_PATTERN.exec(rawMessage)
  if (prefixMatch) {
    const code = prefixMatch[1] as AppErrorCode
    if (KNOWN_CODES.has(code)) {
      const { detail, hint } = splitDetailHint(prefixMatch[2].trim())
      const result: AppError = {
        code,
        title: DEFAULT_TITLES[code],
        detail: detail || rawMessage,
        cause: error,
      }
      if (hint) result.hint = hint
      return result
    }
  }

  const fuzzy = matchFuzzy(rawMessage)
  if (fuzzy) {
    return { ...fuzzy, cause: error }
  }

  return {
    code: "UNKNOWN",
    title: DEFAULT_TITLES.UNKNOWN,
    detail: rawMessage || "未知错误",
    cause: error,
  }
}

export function formatAppErrorDetail(error: AppError): string {
  return error.hint ? `${error.detail}（${error.hint}）` : error.detail
}

export function isFileNotFoundError(error: unknown): boolean {
  const appError = toAppError(error)
  return (
    appError.code === "FILE_NOT_FOUND"
    || /\b(?:not found|does not exist|no such file|missing metadata)\b/i.test(appError.detail)
  )
}

/**
 * 把 lib/api-client.ts 里的 ApiError 映射到分类。
 * 用 duck typing 识别实例（兼容跨 bundle 边界），文案表直接复用 API_ERROR_MESSAGES。
 */
const API_CODE_TO_APP_CODE: Record<string, AppErrorCode> = {
  NETWORK_ERROR: "UPSTREAM_FAILURE",
  LLM_UPSTREAM_ERROR: "UPSTREAM_FAILURE",
  MAINTENANCE: "UPSTREAM_FAILURE",
  PAYMENT_PROVIDER_ERROR: "UPSTREAM_FAILURE",
  RATE_LIMIT_EXCEEDED: "UPSTREAM_FAILURE",
  TOKEN_EXPIRED: "MISSING_CONFIG",
  INVALID_TOKEN: "MISSING_CONFIG",
  SESSION_EXPIRED: "MISSING_CONFIG",
  REFRESH_TOKEN_INVALID: "MISSING_CONFIG",
  REFRESH_TOKEN_REUSED: "MISSING_CONFIG",
  INVALID_CREDENTIALS: "MISSING_CONFIG",
  EMAIL_VERIFY_REQUIRED: "MISSING_CONFIG",
  VERIFY_CODE_INVALID: "MISSING_CONFIG",
  VERIFY_CODE_EXPIRED: "MISSING_CONFIG",
  VERIFY_CODE_REQUIRED: "MISSING_CONFIG",
  PASSWORD_REQUIRED: "MISSING_CONFIG",
}

const ACCOUNT_API_ERROR_CODES = new Set([
  "INVALID_CREDENTIALS",
  "EMAIL_EXISTS",
  "EMAIL_VERIFY_REQUIRED",
  "VERIFY_CODE_INVALID",
  "VERIFY_CODE_EXPIRED",
  "VERIFY_CODE_REQUIRED",
  "PASSWORD_REQUIRED",
  "PASSWORD_TOO_SHORT",
  "EMAIL_DOMAIN_NOT_ALLOWED",
  "INVITATION_CODE_REQUIRED",
  "INVITATION_CODE_INVALID",
  "REGISTRATION_DISABLED",
  "TOKEN_EXPIRED",
  "INVALID_TOKEN",
  "SESSION_EXPIRED",
  "REFRESH_TOKEN_INVALID",
  "REFRESH_TOKEN_REUSED",
  "INCORRECT_OLD_PASSWORD",
  "PASSWORD_SAME_AS_OLD",
  "USERNAME_TAKEN",
  "USERNAME_INVALID",
  "KEY_REGENERATE_FAILED",
  "KEY_NOT_FOUND",
  "ACCOUNT_DISABLED",
])

const PAYMENT_API_ERROR_CODES = new Set([
  "PAYMENT_AMOUNT_OUT_OF_RANGE",
  "PAYMENT_TYPE_DISABLED",
  "PAYMENT_PROVIDER_ERROR",
  "ORDER_NOT_FOUND",
  "ORDER_NOT_PAYABLE",
  "ORDER_EXPIRED",
  "INSUFFICIENT_BALANCE",
])

const REDEEM_API_ERROR_CODES = new Set([
  "REDEEM_CODE_INVALID",
  "REDEEM_CODE_USED",
  "REDEEM_CODE_EXPIRED",
])

function classifyApiError(error: unknown): AppError | null {
  if (!error || typeof error !== "object") return null
  const candidate = error as { name?: unknown; code?: unknown; message?: unknown }
  if (candidate.name !== "ApiError") return null

  const codeKey = typeof candidate.code === "string" ? candidate.code : String(candidate.code ?? "")
  const mappedCode = API_CODE_TO_APP_CODE[codeKey] ?? "UNKNOWN"
  const fallbackDetail = typeof candidate.message === "string" && candidate.message.trim()
    ? candidate.message.trim()
    : "请求失败,请稍后重试"
  const detail = API_ERROR_MESSAGES[codeKey] ?? fallbackDetail

  return {
    code: mappedCode,
    title: getApiErrorTitle(codeKey, mappedCode),
    detail,
    cause: error,
  }
}

function getApiErrorTitle(codeKey: string, mappedCode: AppErrorCode): string {
  if (mappedCode === "UPSTREAM_FAILURE") return DEFAULT_TITLES.UPSTREAM_FAILURE
  if (ACCOUNT_API_ERROR_CODES.has(codeKey)) return "账号操作失败"
  if (PAYMENT_API_ERROR_CODES.has(codeKey)) return "支付操作失败"
  if (REDEEM_API_ERROR_CODES.has(codeKey)) return "兑换失败"
  return DEFAULT_TITLES[mappedCode]
}

function extractMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === "string") return error
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message
    if (typeof message === "string") return message
  }
  try {
    return String(error)
  } catch {
    return ""
  }
}

function matchesAbort(message: string, error: unknown): boolean {
  if (
    error &&
    typeof error === "object" &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  ) {
    return true
  }
  if (/^ABORTED\s*[:：]/.test(message)) return true
  return ABORT_SIGNATURES.includes(message.trim().toLowerCase())
}

/**
 * Rust 侧可用 ` || hint: ...` 把建议附在 detail 之后（可选）。
 * 例如 `UNSUPPORTED_FORMAT: 暂不支持 .doc || hint: 请另存为 .docx 后重试`
 */
function splitDetailHint(text: string): { detail: string; hint?: string } {
  const separator = /\s*\|\|\s*hint\s*[:：]\s*/i
  const parts = text.split(separator)
  if (parts.length >= 2) {
    return { detail: parts[0].trim(), hint: parts.slice(1).join(" ").trim() }
  }
  return { detail: text }
}

/**
 * 历史代码里直接 `throw new Error("中文消息")` 的兜底匹配。
 * 加新规则时优先于改源头加 CODE 前缀。
 */
function matchFuzzy(message: string): AppError | null {
  if (!message) return null
  const trimmed = message.trim()

  if (
    /(暂不支持|不支持该|不支持\s*\.|当前文件类型不在|Unsupported format|extraction not supported)/i.test(trimmed)
  ) {
    return {
      code: "UNSUPPORTED_FORMAT",
      title: DEFAULT_TITLES.UNSUPPORTED_FORMAT,
      detail: trimmed,
    }
  }

  if (/(API Key|未启用 OCR|未启用可用的|请先在设置|完成 LLM 设置|完成 OCR 设置)/.test(trimmed)) {
    return {
      code: "MISSING_CONFIG",
      title: DEFAULT_TITLES.MISSING_CONFIG,
      detail: trimmed,
    }
  }

  if (
    /(达到长度限制|token|context length|过大|过长|too large|too long|超过限制|覆盖率|内容明显短于)/i.test(
      trimmed,
    )
  ) {
    return {
      code: "INPUT_TOO_HEAVY",
      title: DEFAULT_TITLES.INPUT_TOO_HEAVY,
      detail: trimmed,
    }
  }

  if (
    /(GLM-OCR|HTTP\s*\d{3}|请求超时|连接|无法连接|网络|timeout|timed out|ECONN|fetch failed|上游)/i.test(
      trimmed,
    )
  ) {
    return {
      code: "UPSTREAM_FAILURE",
      title: DEFAULT_TITLES.UPSTREAM_FAILURE,
      detail: trimmed,
    }
  }

  if (
    /(文件不存在|路径不是文件|路径不是目录|读取文件失败|读取目录失败|Failed to (read|open|write|delete)|Path (does not exist|is not))/i.test(
      trimmed,
    )
  ) {
    return {
      code: "FILE_IO",
      title: DEFAULT_TITLES.FILE_IO,
      detail: trimmed,
    }
  }

  return null
}

/**
 * 旧版 Office 文件扩展名 → 用户可执行的转换建议。
 * 用于 UNSUPPORTED_FORMAT 场景下生成 hint。
 */
const LEGACY_OFFICE_HINTS: Record<string, string> = {
  doc: "这是 Word 97-2003 旧版 .doc 文件。请在 Word 或 WPS 中「另存为 .docx」后再试。",
  dot: "这是 Word 97-2003 模板文件。请用 Word/WPS 另存为 .docx。",
  ppt: "这是 PowerPoint 97-2003 旧版 .ppt 文件。请用 PowerPoint 或 WPS 另存为 .pptx 后再试。",
  pps: "这是 PowerPoint 97-2003 放映文件。请另存为 .pptx 后再试。",
  wps: "这是 WPS 私有格式。请用 WPS 另存为 .docx 后再试。",
  et: "这是 WPS 表格私有格式。请用 WPS 另存为 .xlsx 后再试。",
  dps: "这是 WPS 演示私有格式。请用 WPS 另存为 .pptx 后再试。",
  pages: "这是 macOS Pages 文件。请在 Pages 中导出为 .docx 后再试。",
  numbers: "这是 macOS Numbers 文件。请导出为 .xlsx 后再试。",
  key: "这是 macOS Keynote 文件。请导出为 .pptx 后再试。",
  epub: "暂不支持 EPUB。可考虑导出为 PDF 后再试。",
  rtf: "暂不支持 RTF。请用 Word/WPS 另存为 .docx 后再试。",
}

export function getLegacyOfficeHint(extension: string): string | undefined {
  return LEGACY_OFFICE_HINTS[extension.toLowerCase()]
}

export function isLegacyOfficeExtension(extension: string): boolean {
  return Object.prototype.hasOwnProperty.call(
    LEGACY_OFFICE_HINTS,
    extension.toLowerCase(),
  )
}

/** 构造 UNSUPPORTED_FORMAT 错误的便捷工厂。 */
export function unsupportedFormatError(extension: string, options?: { cause?: unknown }): Error & AppError {
  const ext = extension.toLowerCase()
  const hint = getLegacyOfficeHint(ext)
  return createAppError("UNSUPPORTED_FORMAT", `暂不支持 .${ext || "unknown"} 格式`, {
    hint,
    cause: options?.cause,
  })
}
