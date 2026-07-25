import { AlertTriangle, Loader2, Wrench } from "lucide-react"
import {
  Marker,
  MarkerContent,
  MarkerIcon,
} from "@/components/ui/marker"
import type { MessagePart } from "@/lib/message-parts"
import { cn } from "@/lib/utils"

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
    <Marker
      variant="border"
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      className={cn(
        "w-fit min-w-56 pb-1.5 text-xs",
        isError ? "border-destructive/25 text-destructive" : "text-muted-foreground",
      )}
    >
      <MarkerIcon className="size-3.5">
        {isError ? (
          <AlertTriangle className="size-3.5" />
        ) : part.status === "running" ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : (
          <Wrench className="size-3.5" />
        )}
      </MarkerIcon>
      <MarkerContent>{isError ? `${part.name} 调用失败` : getToolLabel(part)}</MarkerContent>
    </Marker>
  )
}
