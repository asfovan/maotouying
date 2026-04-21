import { useEffect, useRef, useState } from "react"
import { convertFileSrc } from "@tauri-apps/api/core"
import { renderAsync } from "docx-preview"
import { FileText } from "lucide-react"

interface DocxPreviewProps {
  filePath: string
  fileName: string
  onFallback?: () => void
}

export function DocxPreview({ filePath, fileName, onFallback }: DocxPreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    async function render() {
      if (!containerRef.current) return
      setLoading(true)
      setError(null)

      try {
        const url = convertFileSrc(filePath)
        const response = await fetch(url)
        if (!response.ok) throw new Error(`无法读取文件（${response.status}）`)
        const buffer = await response.arrayBuffer()
        if (cancelled || !containerRef.current) return

        await renderAsync(buffer, containerRef.current, undefined, {
          className: "docx-preview-body",
          inWrapper: false,
          ignoreWidth: true,
          ignoreHeight: false,
          ignoreFonts: false,
          breakPages: true,
          useBase64URL: true,
        })
      } catch (err) {
        if (cancelled) return
        setError(err instanceof Error ? err.message : String(err))
        onFallback?.()
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void render()
    return () => { cancelled = true }
  }, [filePath, onFallback])

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b px-4 py-2 text-xs text-muted-foreground">
        <span className="truncate">{filePath}</span>
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase">DOCX</span>
      </div>

      {loading && (
        <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
          <FileText className="h-5 w-5 animate-pulse" />
          <span>正在加载文档...</span>
        </div>
      )}

      {error && (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <FileText className="h-10 w-10 text-muted-foreground/40" />
          <p className="text-sm text-muted-foreground">原格式预览失败，已切换为文本模式</p>
          <p className="text-xs text-destructive/70">{error}</p>
        </div>
      )}

      <div
        ref={containerRef}
        className="flex-1 overflow-auto p-4 [&_.docx-preview-body]:mx-auto [&_.docx-preview-body]:max-w-[860px]"
        style={{ display: loading || error ? "none" : "block" }}
      />
    </div>
  )
}
