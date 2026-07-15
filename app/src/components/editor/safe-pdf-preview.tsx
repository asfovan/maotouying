import { useEffect, useState } from "react"
import { convertFileSrc } from "@tauri-apps/api/core"
import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener"
import { ExternalLink, FileText, FolderOpen } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  getRuntimePlatform,
  shouldEmbedPdfInWebview,
  type RuntimePlatform,
} from "@/lib/runtime-platform"
import { cn } from "@/lib/utils"
import { showErrorToast } from "@/stores/toast-store"

interface SafePdfPreviewProps {
  filePath: string
  fileName: string
  title: string
  version?: number
  className?: string
}

export function SafePdfPreview({
  filePath,
  fileName,
  title,
  version,
  className,
}: SafePdfPreviewProps) {
  const [platform, setPlatform] = useState<RuntimePlatform | null>(null)

  useEffect(() => {
    let cancelled = false
    void getRuntimePlatform().then((value) => {
      if (!cancelled) {
        setPlatform(value)
      }
    })
    return () => {
      cancelled = true
    }
  }, [])

  if (shouldEmbedPdfInWebview(platform)) {
    const source = `${convertFileSrc(filePath)}${version ? `?v=${version}` : ""}`
    return (
      <object
        key={source}
        data={source}
        type="application/pdf"
        className={cn("h-full w-full", className)}
        title={title}
      >
        <PdfSystemFallback filePath={filePath} fileName={fileName} />
      </object>
    )
  }

  return <PdfSystemFallback filePath={filePath} fileName={fileName} className={className} />
}

function PdfSystemFallback({
  filePath,
  fileName,
  className,
}: {
  filePath: string
  fileName: string
  className?: string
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
        <p className="break-all text-xs text-muted-foreground">{filePath}</p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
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
