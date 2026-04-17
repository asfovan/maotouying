import { useMemo, useState } from "react"
import { ChevronDown, ChevronRight, Search, FileText, FolderOpen, Wrench } from "lucide-react"
import type { ToolCallRecord } from "@/stores/chat-store"

function summarizeResult(call: ToolCallRecord): string {
  if (call.error) {
    return call.error
  }

  if (!call.result) {
    return "执行中..."
  }

  try {
    const parsed = JSON.parse(call.result) as Record<string, unknown>

    if (call.name === "search_in_directory") {
      const scanned = typeof parsed.scanned_files === "number" ? parsed.scanned_files : 0
      const total = typeof parsed.total === "number" ? parsed.total : 0
      return `扫描了 ${scanned} 个文件，命中 ${total} 条`
    }

    if (call.name === "list_directory") {
      const total = typeof parsed.total === "number" ? parsed.total : 0
      return `返回了 ${total} 个条目`
    }
  } catch {
    // Result may be plain text from read_file.
  }

  if (call.name === "read_file") {
    return "已读取文件内容"
  }

  return "执行完成"
}

function getIcon(callName: string) {
  switch (callName) {
    case "search_in_directory":
      return Search
    case "read_file":
      return FileText
    case "list_directory":
      return FolderOpen
    default:
      return Wrench
  }
}

function getState(call: ToolCallRecord): "running" | "error" | "done" {
  if (call.error) return "error"
  if (!call.endedAt) return "running"
  return "done"
}

const STATE_STYLES = {
  running: "border-amber-300/70 bg-amber-50/80 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100",
  done: "border-border bg-background/80 text-foreground",
  error: "border-red-300/70 bg-red-50/80 text-red-950 dark:border-red-900 dark:bg-red-950/30 dark:text-red-100",
} as const

export function ToolCallCard({ call }: { call: ToolCallRecord }) {
  const [expanded, setExpanded] = useState(false)
  const Icon = getIcon(call.name)
  const state = getState(call)
  const argumentsPreview = useMemo(
    () => JSON.stringify(call.arguments, null, 2),
    [call.arguments],
  )
  const resultPreview = (call.error ?? call.result ?? "").slice(0, 500)

  return (
    <div className={`rounded-xl border px-3 py-2 text-xs ${STATE_STYLES[state]}`}>
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        className="flex w-full items-start gap-2 text-left"
      >
        {expanded ? (
          <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        ) : (
          <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        )}
        <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${state === "running" ? "animate-pulse" : ""}`} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{call.name}</div>
          <div className="mt-1 text-[11px] opacity-80">{summarizeResult(call)}</div>
        </div>
      </button>

      {expanded && (
        <div className="mt-3 space-y-3 border-t pt-3">
          <div>
            <div className="mb-1 text-[11px] font-medium opacity-70">arguments</div>
            <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-md bg-black/5 p-2 dark:bg-white/5">
              {argumentsPreview}
            </pre>
          </div>

          {(call.result || call.error) && (
            <div>
              <div className="mb-1 text-[11px] font-medium opacity-70">
                {call.error ? "error" : "result"}
              </div>
              <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-md bg-black/5 p-2 dark:bg-white/5">
                {resultPreview}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
