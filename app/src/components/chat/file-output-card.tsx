import { AlertTriangle, FileText } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { ToolCallRecord } from "@/stores/chat-store"
import { useAppStore } from "@/stores/app-store"
import type { MessagePart } from "@/lib/message-parts"
import { formatAppErrorDetail, toAppError } from "@/lib/app-error"

interface FileOutputResult {
  outputPath?: string
  relativePath?: string
  bytesWritten?: number
  sha256After?: string
  mode?: string
  summary?: string
  error?: string
  message?: string
}

function parseResult(result?: string): FileOutputResult | null {
  if (!result) {
    return null
  }

  try {
    return JSON.parse(result) as FileOutputResult
  } catch {
    return null
  }
}

function formatBytes(bytes?: number): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes)) {
    return "大小未知"
  }
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

interface FileOutputCardProps {
  toolCall?: ToolCallRecord
  part?: Extract<MessagePart, { type: "file" }>
}

export function FileOutputCard({ toolCall, part }: FileOutputCardProps) {
  const result = part
    ? {
        outputPath: part.path,
        relativePath: part.path,
        bytesWritten: part.bytesWritten,
        mode: part.mode,
        summary: part.summary,
      }
    : parseResult(toolCall?.result)
  const setSelectedFile = useAppStore((state) => state.setSelectedFile)
  const setActiveView = useAppStore((state) => state.setActiveView)
  const error = toolCall?.error || result?.error

  if (toolCall && !toolCall.endedAt) {
    return (
      <div className="rounded-lg border bg-background p-3 text-sm">
        <div className="flex items-center gap-2 text-muted-foreground">
          <FileText className="h-4 w-4" />
          <span>正在生成文本产出物</span>
        </div>
      </div>
    )
  }

  if (error) {
    const displayError = formatAppErrorDetail(toAppError(result?.message ?? error))
    return (
      <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
        <div className="flex items-center gap-2 font-medium text-destructive">
          <AlertTriangle className="h-4 w-4" />
          <span>文本产出物生成失败</span>
        </div>
        <p className="mt-2 break-words text-muted-foreground">{displayError}</p>
      </div>
    )
  }

  const targetPath = result?.outputPath
  const displayPath = result?.relativePath ?? result?.outputPath ?? "未返回路径"

  return (
    <div className="rounded-lg border bg-background p-3 text-sm shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 font-medium">
            <FileText className="h-4 w-4 text-emphasis" />
            <span>{result?.mode === "overwrite_draft" ? "已覆盖草稿" : "已生成草稿"}</span>
            <Badge variant="success" size="xs">{formatBytes(result?.bytesWritten)}</Badge>
          </div>
          {result?.summary ? (
            <p className="text-muted-foreground">{result.summary}</p>
          ) : null}
        </div>
        {targetPath ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => {
              setSelectedFile(targetPath)
              setActiveView("materials")
            }}
          >
            打开
          </Button>
        ) : null}
      </div>
      <p className="mt-2 break-all rounded-md bg-muted px-2 py-1 font-mono text-xs text-muted-foreground">
        {displayPath}
      </p>
    </div>
  )
}
