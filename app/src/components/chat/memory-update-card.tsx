import { BrainCircuit, CheckCircle2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import type { MessagePart } from "@/lib/message-parts"
import type { ToolCallRecord } from "@/stores/chat-store"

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
  const result = toolCall ? parseResult(toolCall.result) : part
  if (!result?.path || !result.revision) return null
  const global = result.scope === "global"
  const updatedAt = result.updatedAt ? new Date(result.updatedAt).toLocaleString("zh-CN") : null

  return (
    <div className="space-y-2 rounded-lg border bg-[#EEEEEA] p-3 text-sm shadow-sm dark:bg-muted">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 font-medium">
            <BrainCircuit className="size-4 text-emphasis" aria-hidden="true" />
            <span>记忆已更新</span>
            <Badge variant="success" size="xs"><CheckCircle2 />已写入</Badge>
            <Badge variant="neutral" size="xs">{global ? "全局记忆" : "案件记忆"}</Badge>
          </div>
          <p className="text-xs text-muted-foreground">{result.summary || "AI 已维护 Markdown 记忆文件"}</p>
        </div>
        {updatedAt ? <span className="text-xs text-muted-foreground">{updatedAt}</span> : null}
      </div>
      <div className="rounded-md border border-[#D6D3CC] bg-[#FAF9F5] px-2.5 py-2 text-xs text-muted-foreground dark:bg-background">
        <p className="break-all font-mono">{result.path}</p>
        <p className="mt-1">revision {result.revision.slice(0, 12)}</p>
      </div>
    </div>
  )
}
