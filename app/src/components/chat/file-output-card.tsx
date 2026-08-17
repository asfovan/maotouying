import { FileText } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { ChatFileRef } from "@/components/chat/blocks/chat-file-ref"
import { ChatResultCard } from "@/components/chat/blocks/chat-result-card"
import { ChatProcessLine } from "@/components/chat/blocks/chat-process-line"
import type { ToolCallRecord } from "@/stores/chat-store"
import { useCanOpenCaseFile, useOpenCaseFile } from "@/hooks/use-open-case-file"
import type { MessagePart } from "@/lib/message-parts"
import { formatAppErrorDetail, toAppError } from "@/lib/app-error"
import { formatBytes } from "@/lib/ai-tools/shared/common"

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
  const openCaseFile = useOpenCaseFile()
  const canOpenCaseFile = useCanOpenCaseFile()
  const error = toolCall?.error || result?.error

  if (toolCall && !toolCall.endedAt) {
    return <ChatProcessLine status="running" title="正在生成文本产出物" />
  }

  if (error) {
    const displayError = formatAppErrorDetail(toAppError(result?.message ?? error))
    return (
      <ChatResultCard icon={FileText} title="文本产出物生成失败" tone="error">
        <p className="break-words text-muted-foreground">{displayError}</p>
      </ChatResultCard>
    )
  }

  // part 来源给的是绝对 outputPath，工具调用 JSON 里相对/绝对都可能有，所以两个都试。
  const displayPath = result?.relativePath ?? result?.outputPath ?? "未返回路径"
  const openablePath = [result?.outputPath, result?.relativePath]
    .find((candidate) => canOpenCaseFile(candidate)) ?? null

  return (
    <ChatResultCard
      icon={FileText}
      title={result?.mode === "overwrite_draft" ? "已覆盖草稿" : "已生成草稿"}
      headerMeta={<Badge variant="success" size="xs">{formatBytes(result?.bytesWritten)}</Badge>}
      subtitle={result?.summary}
    >
      <div className="inline-flex max-w-full items-center gap-1.5">
        <ChatFileRef
          path={displayPath}
          showFullPath
          onOpen={openablePath ? () => openCaseFile(openablePath) : undefined}
          className="min-w-0"
        />
      </div>
    </ChatResultCard>
  )
}
