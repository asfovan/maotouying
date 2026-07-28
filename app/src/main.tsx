import React from "react"
import ReactDOM from "react-dom/client"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { RefreshCw, TriangleAlert } from "lucide-react"
import App from "./App"
import { ErrorBoundary } from "@/components/error-boundary"
import { Button } from "@/components/ui/button"
import { blockDisallowedAppContextMenu } from "@/lib/app-context-menu"
import { StripePaymentWindow } from "@/components/payment/stripe-payment-window"
import { setupStripePaymentAccountLifecycle } from "@/lib/stripe-payment-lifecycle"
import "./index.css"

document.addEventListener("contextmenu", blockDisallowedAppContextMenu, true)

function RootErrorFallback({ error }: { error?: Error | null }) {
  return (
    <main className="relative flex h-full min-h-80 items-center justify-center overflow-hidden bg-app-canvas p-6">
      <div className="relative w-full max-w-lg rounded-3xl border border-border/80 bg-card p-6 text-center shadow-xl shadow-foreground/5 sm:p-8" role="alert">
        <div className="mx-auto flex size-11 items-center justify-center rounded-full bg-destructive/10 text-destructive">
          <TriangleAlert className="size-5" aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-lg font-semibold tracking-tight">猫头鹰启动失败</h1>
        <p className="mx-auto mt-2 max-w-md break-words text-sm leading-6 text-muted-foreground">
          {error?.message || "前端界面初始化时发生未知错误。"}
        </p>
        <Button className="mt-6" onClick={() => window.location.reload()}>
          <RefreshCw className="size-4" aria-hidden="true" />
          重新加载
        </Button>
      </div>
    </main>
  )
}

window.addEventListener("vite:preloadError", (event) => {
  const payload = "payload" in event ? (event as Event & { payload?: unknown }).payload : event
  console.error("Vite preload failed:", payload)
})

const root = document.getElementById("root")

if (!root) {
  throw new Error("Missing #root element")
}

const isStripePaymentWindow = getCurrentWindow().label === "stripe-payment"
if (!isStripePaymentWindow) {
  setupStripePaymentAccountLifecycle()
}

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <ErrorBoundary fallback={(error) => <RootErrorFallback error={error} />}>
      {isStripePaymentWindow ? <StripePaymentWindow /> : <App />}
    </ErrorBoundary>
  </React.StrictMode>
)
