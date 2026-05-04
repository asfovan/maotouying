import { AlertTriangle, Loader2, Wrench } from "lucide-react"
import type { MessagePart } from "@/lib/message-parts"

interface ToolStatusBarProps {
  part: Extract<MessagePart, { type: "tool" }>
}

function getToolLabel(part: Extract<MessagePart, { type: "tool" }>): string {
  if (part.titleOverride) {
    return part.titleOverride
  }

  switch (part.name) {
    case "read_file":
      return "正在读取文件"
    case "list_directory":
      return "正在列出目录"
    case "search_in_directory":
      return "正在搜索材料"
    case "write_text_file":
      return "正在生成文本产出物"
    case "propose_text_patch":
      return "正在生成文本补丁"
    case "run_document_desensitization":
      return "正在执行文档脱敏"
    case "run_contract_review":
      return "正在执行合同审查"
    case "run_timeline_extraction":
      return "正在提取时间线"
    default:
      return `正在执行 ${part.name}`
  }
}

export function ToolStatusBar({ part }: ToolStatusBarProps) {
  if (part.status === "completed") {
    return null
  }

  const isError = part.status === "error"
  return (
    <div
      className={`flex items-center gap-2 rounded-md border px-3 py-2 text-xs ${
        isError
          ? "border-destructive/30 bg-destructive/5 text-destructive"
          : "bg-background text-muted-foreground"
      }`}
    >
      {isError ? (
        <AlertTriangle className="h-3.5 w-3.5" />
      ) : part.status === "running" ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <Wrench className="h-3.5 w-3.5" />
      )}
      <span>{isError ? `${part.name} 调用失败` : getToolLabel(part)}</span>
    </div>
  )
}
