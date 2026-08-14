import { isAbortError, toAppError } from "@/lib/app-error"
import { isOcrConflictErrorMessage } from "@/lib/ocr-cache"

export interface TaskErrorClassifyOptions {
  permissionDeniedCode?: string
  fileNotFoundCode?: string
  unsupportedScopeCode?: string
}

/**
 * 工作流任务统一错误分类。调用方只负责提供该入口对权限、路径错误的外部码映射。
 */
export function classifyTaskError(
  error: unknown,
  options: TaskErrorClassifyOptions = {},
): string {
  const message = error instanceof Error ? error.message : String(error ?? "")
  if (isAbortError(error)) return "ABORTED"

  const appError = toAppError(error)
  if (appError.code === "MEMBERSHIP_REQUIRED" || message.includes("MEMBERSHIP_REQUIRED")) {
    return "MEMBERSHIP_REQUIRED"
  }
  if (appError.code === "PERMISSION_DENIED" || message.includes("PERMISSION_DENIED")) {
    return options.permissionDeniedCode ?? "PERMISSION_DENIED"
  }
  if (isOcrConflictErrorMessage(message)) return "OCR_CONFLICT"
  if (
    options.unsupportedScopeCode
    && (message.includes("UNSUPPORTED_SCOPE_PATH_COMBINATION") || /\bscope\b/i.test(message))
  ) {
    return options.unsupportedScopeCode
  }
  if (
    appError.code === "PATH_OUT_OF_CASE"
    || message.includes("PATH_OUT_OF_CASE")
    || message.includes("路径越权")
  ) {
    return "PATH_OUT_OF_CASE"
  }
  if (
    appError.code === "FILE_NOT_FOUND"
    || message.includes("FILE_NOT_FOUND")
    || message.includes("路径不存在")
  ) {
    return options.fileNotFoundCode ?? "FILE_NOT_FOUND"
  }
  if (appError.code === "UNSUPPORTED_FORMAT" || message.includes("UNSUPPORTED_FORMAT")) {
    return "UNSUPPORTED_FORMAT"
  }
  return "LLM_FAILURE"
}

export function isRetryableTaskError(code: string): boolean {
  return code === "LLM_FAILURE" || code === "ABORTED"
}
