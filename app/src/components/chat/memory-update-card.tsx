import { BrainCircuit, CheckCircle2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { ChatFileRef } from "@/components/chat/blocks/chat-file-ref"
import { ChatResultCard } from "@/components/chat/blocks/chat-result-card"
import type { MessagePart } from "@/lib/message-parts"
import type { ToolCallRecord } from "@/stores/chat-store"
import { useOpenCaseFile } from "@/hooks/use-open-case-file"

interface MemoryUpdateResult {
  scope?: string
  path?: string
  summary?: string
  revision?: string
  updatedAt?: string
}

function parseResult(value?: string): MemoryUpdateResult | null {
  if (!value) return null
  try { return JSON.parse(value) as MemoryUpdateResult } catch { return null }
}

export function MemoryUpdateCard({
  toolCall,
  part,
}: {
  toolCall?: ToolCallRecord
  part?: Extract<MessagePart, { type: "memory_update" }>
}) {
  const openCaseFile = useOpenCaseFile()
  const result = toolCall ? parseResult(toolCall.result) : part
  if (!result?.path || !result.revision) return null
  // 全局记忆在 appDataDir 下，openFileTab 只认案件内路径，所以不给它挂打开。
  const global = result.scope === "global"
  const updatedAt = result.updatedAt ? new Date(result.updatedAt).toLocaleString("zh-CN") : null

  return (
    <ChatResultCard
      icon={BrainCircuit}
      title="记忆已更新"
      headerMeta={
        <>
          <Badge variant="success" size="xs"><CheckCircle2 />已写入</Badge>
          <Badge variant="neutral" size="xs">{global ? "全局记忆" : "案件记忆"}</Badge>
        </>
      }
      subtitle={
        <>
          {result.summary || "AI 已维护 Markdown 记忆文件"}
          {updatedAt ? <span className="ml-2 opacity-80">{updatedAt}</span> : null}
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <ChatFileRef
          path={result.path}
          showFullPath
          onOpen={global ? undefined : () => openCaseFile(result.path!)}
        />
        <span className="tabular-nums">revision {result.revision.slice(0, 12)}</span>
      </div>
    </ChatResultCard>
  )
}
