import { AlertTriangle, CheckCircle2, ChevronDown, Loader2, Wrench } from "lucide-react"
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
    case "run_batch_analysis":
      return "正在批量分析案件材料"
    case "read_memory":
      return "正在读取记忆文件"
    case "write_memory":
      return "正在维护记忆文件"
    case "write_docx_file":
      return "正在生成文书"
    case "read_by_ref":
      return "正在续读工具结果"
    case "web_search":
      return "正在联网搜索"
    default:
      return part.argumentsSummary
        ? `正在执行工具：${part.argumentsSummary}`
        : "正在执行工具"
  }
}

function getCompletedToolName(part: Extract<MessagePart, { type: "tool" }>): string {
  if (part.titleOverride) return part.titleOverride

  switch (part.name) {
    case "read_file":
      return "文件读取"
    case "list_directory":
      return "目录读取"
    case "search_in_directory":
      return "材料搜索"
    case "write_text_file":
      return "文本产出物生成"
    case "propose_text_patch":
      return "文本补丁生成"
    case "run_document_desensitization":
      return "文档脱敏"
    case "run_contract_review":
      return "合同审查"
    case "run_timeline_extraction":
      return "时间线提取"
    case "run_batch_analysis":
      return "案件材料批量分析"
    case "read_memory":
      return "记忆读取"
    case "write_memory":
      return "记忆维护"
    case "write_docx_file":
      return "文书生成"
    case "read_by_ref":
      return "工具结果续读"
    case "web_search":
      return "联网搜索"
    default:
      return "工具执行"
  }
}

function formatBytes(bytes?: number): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return null
  if (bytes < 1024) return `${Math.floor(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function ToolStatusBar({ part }: ToolStatusBarProps) {
  if (part.status === "completed") {
    const resultSize = formatBytes(part.resultBytes)
    return (
      <details className="w-fit min-w-56 text-xs text-muted-foreground">
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md py-1.5 [&::-webkit-details-marker]:hidden">
          <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
          <span className="font-medium text-foreground/80">{getCompletedToolName(part)}</span>
          {part.argumentsSummary ? (
            <span className="max-w-80 truncate" title={part.argumentsSummary}>
              {part.argumentsSummary}
            </span>
          ) : null}
          {resultSize ? <span className="shrink-0 tabular-nums">{resultSize}</span> : null}
          <ChevronDown className="size-3 shrink-0" aria-hidden="true" />
        </summary>
        <div className="ml-5 border-l border-border pl-3 py-1 text-[11px]">
          工具调用已完成；展开项保留本次调用摘要。
        </div>
      </details>
    )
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
      <MarkerContent>{isError ? `${getCompletedToolName(part)}调用失败` : getToolLabel(part)}</MarkerContent>
    </Marker>
  )
}
