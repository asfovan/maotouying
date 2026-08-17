import { createElement } from "react"
import { AlertTriangle, FileQuestion, Info, Lock, Settings, Wifi, type LucideIcon } from "lucide-react"
import { toast } from "sonner"

import { toAppError, type AppError, type AppErrorCode } from "@/lib/app-error"

export type ToastVariant = "success" | "error" | "info" | "warning"

const DEFAULT_DURATION_MS = 3000
const ERROR_DURATION_MS = 6000

const ERROR_ICONS: Record<AppErrorCode, LucideIcon> = {
  UNSUPPORTED_FORMAT: FileQuestion,
  MISSING_CONFIG: Settings,
  INPUT_TOO_HEAVY: AlertTriangle,
  UPSTREAM_FAILURE: Wifi,
  FILE_NOT_FOUND: FileQuestion,
  PERMISSION_DENIED: FileQuestion,
  LOGIN_REQUIRED: Lock,
  WORKFLOW_UNAVAILABLE: Lock,
  FILE_EXISTS: AlertTriangle,
  FILE_CONFLICT: AlertTriangle,
  JSON_PARSE: AlertTriangle,
  INVALID_ARGUMENT: AlertTriangle,
  INVALID_CASE_NAME: AlertTriangle,
  PATH_OUT_OF_CASE: AlertTriangle,
  FILE_IO: FileQuestion,
  ABORTED: Info,
  UNKNOWN: AlertTriangle,
}

export function showToast(
  message: string,
  variant: ToastVariant = "info",
  durationMs: number = DEFAULT_DURATION_MS,
) {
  return toast[variant](message, { duration: durationMs })
}

export interface ShowErrorToastOptions {
  /** 操作上下文，用于拼出「导出失败：xxx」式标题。例如「导出」「保存」「打印」 */
  operation?: string
  /** 完全覆盖标题（与 operation 二选一） */
  title?: string
}

/**
 * 把任意错误归一成 AppError 后弹出 toast。
 * - ABORTED 类别静默返回 null（用户主动取消不算错）
 * - 错误 toast 默认停留 6 秒，给用户时间看完
 * - 可传 operation 保留「xx 失败」操作上下文：title 变为「{operation}失败：{分类标题}」
 *
 * 返回归一化后的 AppError，调用方可继续用于 inline 显示或日志。
 */
export function showErrorToast(
  error: unknown,
  options?: ShowErrorToastOptions,
): AppError | null {
  const appError = toAppError(error)
  if (appError.code === "ABORTED") {
    return null
  }
  // 抛错方可以在 createAppError 时设 silent: true,告诉 UI 层"这个错只用作下游
  // 控制流,不要弹 toast"。例如 LLM 工具链路里的 OCR 配置缺失——LLM 自己会用
  // 自然语言告知用户,无需再叠加 toast。
  if (appError.silent) {
    return appError
  }

  const title = options?.title
    ?? (options?.operation
      ? `${options.operation}失败：${appError.title}`
      : appError.title)

  toast.error(title, {
    description: appError.hint
      ? `${appError.detail}\n${appError.hint}`
      : appError.detail,
    duration: ERROR_DURATION_MS,
    icon: createElement(ERROR_ICONS[appError.code], { className: "size-4" }),
  })

  return appError
}
