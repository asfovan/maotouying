import { X } from "lucide-react"
import { useToastStore } from "@/stores/toast-store"

const TOAST_STYLES = {
  success: "border-emerald-200 bg-emerald-50 text-emerald-900",
  error: "border-destructive/30 bg-destructive/10 text-destructive",
  warning: "border-amber-200 bg-amber-50 text-amber-900",
  info: "border-border bg-popover text-popover-foreground",
} as const

export function ToastRegion() {
  const toasts = useToastStore((s) => s.toasts)
  const dismissToast = useToastStore((s) => s.dismissToast)

  return (
    <div className="pointer-events-none fixed top-4 right-4 z-[100] flex w-full max-w-sm flex-col gap-2">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`pointer-events-auto flex items-start gap-3 rounded-xl border px-4 py-3 shadow-lg ${TOAST_STYLES[toast.variant]}`}
        >
          <p className="min-w-0 flex-1 text-sm">{toast.message}</p>
          <button
            type="button"
            onClick={() => dismissToast(toast.id)}
            className="shrink-0 rounded p-1 opacity-70 transition-opacity hover:opacity-100"
            aria-label="关闭提示"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  )
}
