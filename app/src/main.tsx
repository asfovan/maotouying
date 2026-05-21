import React from "react"
import ReactDOM from "react-dom/client"
import App from "./App"
import { ErrorBoundary } from "@/components/error-boundary"
import "./index.css"

function RootErrorFallback({ error }: { error?: Error | null }) {
  return (
    <div className="flex h-screen flex-col items-center justify-center gap-3 bg-background p-6 text-sm text-muted-foreground">
      <p className="font-medium text-destructive">猫头鹰启动失败</p>
      <p className="max-w-xl text-center text-xs">
        {error?.message || "前端界面初始化时发生未知错误。"}
      </p>
      <button
        type="button"
        className="rounded border px-3 py-1 text-xs hover:bg-muted"
        onClick={() => window.location.reload()}
      >
        重新加载
      </button>
    </div>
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

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <ErrorBoundary fallback={(error) => <RootErrorFallback error={error} />}>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
)
