import { create } from "zustand"

import { toAppError, type AppError, type AppErrorCode } from "@/lib/app-error"

export type ToastVariant = "success" | "error" | "info" | "warning"

export interface ToastItem {
  id: number
  message: string
  variant: ToastVariant
  /** 可选粗体标题，与 message 一同展示 */
  title?: string
  /** 可选灰色辅助行，常用于行动建议 */
  hint?: string
  /** 仅 error 类 toast 设置，便于 UI 标注分类（图标/颜色等） */
  errorCode?: AppErrorCode
}

interface ToastInput {
  message: string
  variant?: ToastVariant
  title?: string
  hint?: string
  errorCode?: AppErrorCode
  durationMs?: number
}

interface ToastState {
  toasts: ToastItem[]
  pushToast: (input: ToastInput) => number
  dismissToast: (id: number) => void
}

const DEFAULT_DURATION_MS = 3000
const ERROR_DURATION_MS = 6000

let toastCounter = 0

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  pushToast: ({ message, variant = "info", title, hint, errorCode, durationMs }) => {
    toastCounter += 1
    const id = toastCounter

    const item: ToastItem = { id, message, variant }
    if (title !== undefined) item.title = title
    if (hint !== undefined) item.hint = hint
    if (errorCode !== undefined) item.errorCode = errorCode

    set((state) => ({ toasts: [...state.toasts, item] }))

    const ttl =
      durationMs ?? (variant === "error" ? ERROR_DURATION_MS : DEFAULT_DURATION_MS)
    window.setTimeout(() => {
      useToastStore.getState().dismissToast(id)
    }, ttl)

    return id
  },
  dismissToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((toast) => toast.id !== id),
    })),
}))

export function showToast(message: string, variant: ToastVariant = "info") {
  return useToastStore.getState().pushToast({ message, variant })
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

  useToastStore.getState().pushToast({
    message: appError.detail,
    variant: "error",
    title,
    ...(appError.hint !== undefined ? { hint: appError.hint } : {}),
    errorCode: appError.code,
  })

  return appError
}
