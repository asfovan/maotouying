import { AlertTriangle, CheckCircle2, FileQuestion, Info, Settings, Wifi, X } from "lucide-react"
import type { LucideIcon } from "lucide-react"

import { useToastStore } from "@/stores/toast-store"
import type { AppErrorCode } from "@/lib/app-error"

const TOAST_STYLES = {
  success: "border-emerald-200 bg-emerald-50 text-emerald-900",
  error: "border-destructive/30 bg-destructive/10 text-destructive",
  warning: "border-amber-200 bg-amber-50 text-amber-900",
  info: "border-border bg-popover text-popover-foreground",
} as const

const ERROR_ICONS: Record<AppErrorCode, LucideIcon> = {
  UNSUPPORTED_FORMAT: FileQuestion,
  MISSING_CONFIG: Settings,
  INPUT_TOO_HEAVY: AlertTriangle,
  UPSTREAM_FAILURE: Wifi,
  FILE_NOT_FOUND: FileQuestion,
  PERMISSION_DENIED: FileQuestion,
  FILE_EXISTS: AlertTriangle,
  FILE_CONFLICT: AlertTriangle,
  JSON_PARSE: AlertTriangle,
  INVALID_CASE_NAME: AlertTriangle,
  PATH_OUT_OF_CASE: AlertTriangle,
  FILE_IO: FileQuestion,
  ABORTED: Info,
  UNKNOWN: AlertTriangle,
}

const VARIANT_ICONS = {
  success: CheckCircle2,
  warning: AlertTriangle,
  info: Info,
} as const

export function ToastRegion() {
  const toasts = useToastStore((s) => s.toasts)
  const dismissToast = useToastStore((s) => s.dismissToast)

  return (
    <div className="pointer-events-none fixed top-4 right-4 z-[100] flex w-full max-w-sm flex-col gap-2">
      {toasts.map((toast) => {
        const Icon =
          toast.variant === "error"
            ? ERROR_ICONS[toast.errorCode ?? "UNKNOWN"]
            : toast.variant === "success"
              ? VARIANT_ICONS.success
              : toast.variant === "warning"
                ? VARIANT_ICONS.warning
                : VARIANT_ICONS.info
        return (
          <div
            key={toast.id}
            className={`pointer-events-auto flex items-start gap-3 rounded-xl border px-4 py-3 shadow-lg ${TOAST_STYLES[toast.variant]}`}
          >
            <Icon className="mt-0.5 h-4 w-4 shrink-0 opacity-80" />
            <div className="min-w-0 flex-1 space-y-1">
              {toast.title && (
                <p className="text-sm font-semibold leading-tight">{toast.title}</p>
              )}
              <p className="text-sm leading-snug break-words">{toast.message}</p>
              {toast.hint && (
                <p className="text-xs opacity-80 leading-snug break-words">{toast.hint}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              className="shrink-0 rounded p-1 opacity-70 transition-opacity hover:opacity-100"
              aria-label="关闭提示"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
