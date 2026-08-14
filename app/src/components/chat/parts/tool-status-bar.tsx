import { Wrench } from "lucide-react"
import { ChatProcessLine } from "@/components/chat/blocks/chat-process-line"
import type { MessagePart } from "@/lib/message-parts"

interface ToolStatusBarProps {
  part: Extract<MessagePart, { type: "tool" }>
}

type ToolPart = Extract<MessagePart, { type: "tool" }>

function getToolLabel(part: ToolPart): string {
  switch (part.name) {
    case "read_file":
      return "正在读取文件"
    case "list_directory":
      return "正在读取目录"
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
      return "正在读取记忆"
    case "write_memory":
      return "正在维护记忆"
    case "write_docx_file":
      return "正在生成文书"
    case "read_by_ref":
      return "正在续读工具结果"
    case "web_search":
      return "正在联网搜索"
    default:
      return "正在执行工具"
  }
}

function getCompletedToolName(part: ToolPart): string {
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

export function formatToolDuration(durationMs?: number): string | null {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0) return null
  if (durationMs < 1000) return `${Math.round(durationMs)} 毫秒`
  const seconds = durationMs / 1000
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)} 秒`
  const minutes = Math.floor(seconds / 60)
  return `${minutes} 分 ${Math.round(seconds % 60)} 秒`
}

export function ToolStatusBar({ part }: ToolStatusBarProps) {
  if (part.status === "completed") {
    const summary = part.argumentsSummary?.trim()
    return (
      <ChatProcessLine
        status="completed"
        title={`${getCompletedToolName(part)}已完成`}
        meta={[summary, formatBytes(part.resultBytes), formatToolDuration(part.durationMs)]}
      >
        {/* Only worth expanding when the header had to truncate the arguments. */}
        {summary && summary.length > 32 ? (
          <p className="break-words">{summary}</p>
        ) : null}
      </ChatProcessLine>
    )
  }

  const isError = part.status === "error"
  return (
    <ChatProcessLine
      status={isError ? "error" : "running"}
      icon={part.status === "pending" ? Wrench : undefined}
      title={isError ? `${getCompletedToolName(part)}失败` : getToolLabel(part)}
      meta={[part.argumentsSummary]}
    />
  )
}
