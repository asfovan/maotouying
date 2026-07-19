import { LoaderCircle, ShieldCheck } from "lucide-react"

interface AppLoadingScreenProps {
  title: string
  description?: string
}

export function AppLoadingScreen({
  title,
  description = "正在读取保存在本机的工作区数据，请稍候。",
}: AppLoadingScreenProps) {
  return (
    <main
      className="relative flex h-full min-h-80 items-center justify-center overflow-hidden bg-app-canvas px-6 py-12"
      aria-busy="true"
      aria-live="polite"
    >
      <div className="relative flex w-full max-w-sm flex-col items-center text-center">
        <div className="mb-8 flex size-14 items-center justify-center rounded-2xl bg-action text-lg font-semibold tracking-tight text-action-foreground shadow-sm">
          M
        </div>
        <LoaderCircle className="mb-4 size-5 animate-spin text-emphasis" aria-hidden="true" />
        <h1 className="text-lg font-semibold tracking-tight text-foreground">{title}</h1>
        <p className="mt-2 max-w-xs text-sm leading-6 text-muted-foreground">{description}</p>
        <div className="mt-8 flex items-center gap-2 rounded-full border border-border/80 bg-card px-3 py-1.5 text-xs text-muted-foreground shadow-xs">
          <ShieldCheck className="size-3.5 text-emphasis" aria-hidden="true" />
          本地优先 · 案件资料保存在你的设备上
        </div>
      </div>
    </main>
  )
}
