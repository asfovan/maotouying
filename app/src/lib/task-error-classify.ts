import { isAbortError, isAccessDeniedError, toAppError } from "@/lib/app-error"
import { isOcrConflictErrorMessage } from "@/lib/ocr-cache"

export interface TaskErrorClassifyOptions {
  /**
   * 未登录 / 工作流不可用时使用的外部码。这类失败重试无用，调用方拿到它之后
   * 通常还要把错误继续上抛，让整个任务停下来。
   */
  accessDeniedCode?: string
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
  const accessDeniedCode = isAccessDeniedError(error)
    ? appError.code
    : message.includes("WORKFLOW_UNAVAILABLE")
      ? "WORKFLOW_UNAVAILABLE"
      : message.includes("LOGIN_REQUIRED")
        ? "LOGIN_REQUIRED"
        : null
  if (accessDeniedCode) {
    return options.accessDeniedCode ?? accessDeniedCode
  }
  // 操作系统文件权限、北大法宝 403 等：可恢复，按普通任务失败处理，不要和上面的
  // 授权失败混在一起，否则一个读不到的文件会让整次任务停摆。
  if (appError.code === "PERMISSION_DENIED" || message.includes("PERMISSION_DENIED")) {
    return "PERMISSION_DENIED"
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
