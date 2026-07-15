import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener"
import { ExternalLink, FileText, FolderOpen, LoaderCircle, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { showErrorToast } from "@/stores/toast-store"

export function PdfLoadingState({ className }: { className?: string }) {
  return (
    <div className={cn("flex h-full min-h-48 items-center justify-center gap-2 text-sm text-muted-foreground", className)}>
      <LoaderCircle className="h-4 w-4 animate-spin" />
      正在加载 PDF…
    </div>
  )
}

export function PdfSystemFallback({
  filePath,
  fileName,
  errorDetail,
  className,
  onRetry,
}: {
  filePath: string
  fileName: string
  errorDetail?: string
  className?: string
  onRetry?: () => void
}) {
  async function handleOpen() {
    try {
      await openPath(filePath)
    } catch (error) {
      showErrorToast(error, { operation: "打开 PDF" })
    }
  }

  async function handleReveal() {
    try {
      await revealItemInDir(filePath)
    } catch (error) {
      showErrorToast(error, { operation: "定位 PDF" })
    }
  }

  return (
    <div className={cn("flex h-full flex-col items-center justify-center gap-4 p-6 text-center", className)}>
      <FileText className="h-12 w-12 text-muted-foreground/30" />
      <div className="max-w-xl space-y-1">
        <p className="text-sm font-medium">{fileName}</p>
        <p className="break-all text-xs text-muted-foreground">应用内 PDF 预览加载失败，可重试或使用系统应用打开。</p>
        {errorDetail ? (
          <p className="break-all text-xs text-destructive">{errorDetail}</p>
        ) : null}
        <p className="break-all text-xs text-muted-foreground">{filePath}</p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {onRetry ? (
          <Button type="button" variant="outline" onClick={onRetry}>
            <RotateCcw className="h-4 w-4" />
            重试应用内预览
          </Button>
        ) : null}
        <Button type="button" variant="outline" onClick={() => void handleOpen()}>
          <ExternalLink className="h-4 w-4" />
          使用系统应用打开
        </Button>
        <Button type="button" variant="outline" onClick={() => void handleReveal()}>
          <FolderOpen className="h-4 w-4" />
          在文件管理器中显示
        </Button>
      </div>
    </div>
  )
}
