import { Wrench } from "lucide-react"
import { ChatProcessLine } from "@/components/chat/blocks/chat-process-line"
import type { MessagePart } from "@/lib/message-parts"
import type { ToolOutcomeDiagnostics } from "@/lib/ai-tool-outcome"
import { formatBytes as formatByteSize } from "@/lib/ai-tools/shared/common"
import { formatDuration } from "@/lib/format-duration"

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
      return part.outcome?.scope === "file" ? "全文分析" : "案件材料批量分析"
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

function formatToolBytes(bytes?: number): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return null
  return formatByteSize(bytes)
}

function getIncompleteToolName(part: ToolPart): string {
  if (part.name === "read_file") return "文件页段读取不完整"
  if (part.name === "run_batch_analysis") {
    return part.outcome?.scope === "file" ? "全文分析未完成" : "批量材料分析未完成"
  }
  return `${getCompletedToolName(part)}未完成`
}

function getOutcomeMeta(part: ToolPart): string[] {
  const outcome = part.outcome
  if (!outcome) return []
  const meta: string[] = []
  if (typeof outcome.completedPages === "number" && typeof outcome.totalPages === "number") {
    const requestedPages = part.name === "read_file"
      && typeof outcome.startPage === "number"
      && typeof outcome.endPage === "number"
      && outcome.endPage >= outcome.startPage
      ? Math.max(0, outcome.endPage - outcome.startPage + 1)
      : outcome.totalPages
    meta.push(`完整 ${outcome.completedPages}/${requestedPages} 页`)
    if (part.name === "read_file" && requestedPages !== outcome.totalPages) {
      meta.push(`文档共 ${outcome.totalPages} 页`)
    }
  }
  if (outcome.missingPages?.length) {
    meta.push(`缺失 ${outcome.missingPages.length} 页`)
  }
  if (typeof outcome.completedFiles === "number") {
    const totalFiles = outcome.completedFiles
      + (outcome.failedFiles ?? 0)
      + (outcome.pendingFiles ?? 0)
    if (totalFiles > 0) meta.push(`完成 ${outcome.completedFiles}/${totalFiles} 个文件`)
  }
  if (outcome.canResume) meta.push("可恢复")
  const diagnostics = outcome.diagnostics
  if (diagnostics?.resumedTaskId) {
    meta.push(describeResumedWork(diagnostics))
  }
  if (
    part.name === "run_batch_analysis"
    && diagnostics
    && typeof diagnostics.checkpointHitPages === "number"
    && typeof diagnostics.requestedPages === "number"
  ) {
    meta.push(`OCR 缓存 ${diagnostics.checkpointHitPages}/${diagnostics.requestedPages} 页`)
  }
  if (part.name === "run_batch_analysis" && typeof diagnostics?.ocrBatchTasks === "number") {
    meta.push(`OCR 批次任务 ${diagnostics.ocrBatchTasks}`)
  }
  if (
    part.name === "run_batch_analysis"
    && typeof diagnostics?.singlePageRetryAttempts === "number"
  ) {
    meta.push(`单页补救 ${diagnostics.singlePageRetryAttempts} 页`)
  }
  if (part.name === "run_batch_analysis" && diagnostics?.resultTruncated) {
    meta.push("结果受预算裁剪")
  }
  if (
    part.name === "run_batch_analysis"
    && typeof diagnostics?.pdfWindowMaxConcurrency === "number"
    && diagnostics.pdfWindowMaxConcurrency > 1
  ) {
    meta.push(`页窗并发 ${diagnostics.pdfWindowMaxConcurrency} 路`)
  }
  return meta
}

/**
 * A resume that carried nothing over still resumed — say so rather than
 * printing "续跑 0 段", which reads like the resume itself failed.
 */
export function describeResumedWork(diagnostics: ToolOutcomeDiagnostics): string {
  const windows = diagnostics.resumedAnalysedWindows ?? 0
  const pages = diagnostics.resumedAnalysedPages ?? 0
  if (windows === 0 && pages === 0) return "续跑（无已分析进度）"
  return `续跑 ${windows} 段（${pages} 页已分析）`
}

export function getBatchDiagnostics(part: ToolPart): string[] {
  if (part.name !== "run_batch_analysis" || !part.outcome?.diagnostics) return []
  const diagnostics = part.outcome.diagnostics
  const lines: string[] = []
  if (diagnostics.resumedTaskId) {
    lines.push(`续跑任务 ${diagnostics.resumedTaskId}：${describeResumedWork(diagnostics)}`)
  }
  if (
    typeof diagnostics.checkpointHitPages === "number"
    && typeof diagnostics.requestedPages === "number"
  ) {
    lines.push(`页级 checkpoint：命中 ${diagnostics.checkpointHitPages}/${diagnostics.requestedPages} 页`)
  }
  if (typeof diagnostics.ocrBatchTasks === "number") {
    lines.push(
      `OCR：批次任务 ${diagnostics.ocrBatchTasks}，新写入 ${diagnostics.ocrPagesPersisted ?? 0} 页，`
      + `边界完整 ${diagnostics.boundaryCompleteBatches ?? 0} 批，不完整 ${diagnostics.boundaryIncompleteBatches ?? 0} 批`,
    )
  }
  if (typeof diagnostics.singlePageRetryAttempts === "number") {
    lines.push(
      `单页补救：尝试 ${diagnostics.singlePageRetryAttempts} 页，成功 ${diagnostics.singlePageRetrySuccesses ?? 0} 页`,
    )
  }
  if (typeof diagnostics.llmRequestCount === "number") {
    lines.push(
      `模型分析：${diagnostics.llmRequestCount} 次调用，累计等待 ${formatDuration(diagnostics.llmRequestDurationMs ?? 0)}`,
    )
  }
  if (typeof diagnostics.pdfWindowMaxConcurrency === "number") {
    lines.push(`页窗并发：峰值 ${diagnostics.pdfWindowMaxConcurrency} 路`)
  }
  const phaseDurations = [
    ["全文 checkpoint", diagnostics.pdfPreparationReadDurationMs],
    ["页窗读取", diagnostics.pdfWindowReadDurationMs],
    ["页窗分析累计", diagnostics.pdfWindowAnalysisDurationMs],
    ["页窗并发阶段", diagnostics.pdfWindowPhaseDurationMs],
    ["分层归并", diagnostics.pdfReduceDurationMs],
  ] as const
  const phaseText = phaseDurations
    .flatMap(([label, duration]) => (
      typeof duration === "number" ? [`${label} ${formatDuration(duration)}`] : []
    ))
  if (phaseText.length > 0) lines.push(`阶段耗时：${phaseText.join("；")}`)
  if (typeof diagnostics.resultTruncated === "boolean") {
    lines.push(
      diagnostics.resultTruncated
        ? `结果预算：已裁剪（原始 ${formatByteSize(diagnostics.resultOriginalBytes ?? 0)}，保存 ${formatByteSize(diagnostics.resultStoredBytes ?? 0)}）`
        : `结果预算：未裁剪（${formatByteSize(diagnostics.resultStoredBytes ?? 0)}）`,
    )
  }
  return lines
}

function getToolDetails(part: ToolPart, summary?: string) {
  const diagnostics = getBatchDiagnostics(part)
  if ((!summary || summary.length <= 32) && diagnostics.length === 0 && !part.outcome?.hint) {
    return null
  }
  return (
    <div className="space-y-1">
      {part.outcome?.hint ? <p className="break-words">{part.outcome.hint}</p> : null}
      {summary && summary.length > 32 ? <p className="break-words">{summary}</p> : null}
      {diagnostics.map((line) => <p key={line} className="break-words">{line}</p>)}
    </div>
  )
}

export function formatToolDuration(durationMs?: number): string | null {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0) return null
  return formatDuration(durationMs, { showMilliseconds: true })
}

export function ToolStatusBar({ part }: ToolStatusBarProps) {
  const summary = part.argumentsSummary?.trim()
  const outcomeMeta = getOutcomeMeta(part)
  // 全文工具参数通常是一段很长的 JSON。把关键诊断放在它前面，避免折叠行
  // 被参数截断后看不到缓存、OCR 与补救计数。
  const primaryMeta = part.name === "run_batch_analysis"
    ? [...outcomeMeta, summary]
    : [summary, ...outcomeMeta]
  if (part.outcome?.status === "partial") {
    return (
      <ChatProcessLine
        status="warning"
        title={getIncompleteToolName(part)}
        meta={[
          ...primaryMeta,
          formatToolBytes(part.resultBytes),
          formatToolDuration(part.durationMs),
        ]}
      >
        {getToolDetails(part, summary)}
      </ChatProcessLine>
    )
  }

  if (part.outcome?.status === "cancelled") {
    return (
      <ChatProcessLine
        status="neutral"
        title="已取消，进度已保留"
        meta={[...primaryMeta, formatToolDuration(part.durationMs)]}
      />
    )
  }

  if (part.outcome?.status === "failed") {
    return (
      <ChatProcessLine
        status="error"
        title={`${getCompletedToolName(part)}失败`}
        meta={[...primaryMeta, formatToolDuration(part.durationMs)]}
      />
    )
  }

  if (part.status === "completed") {
    return (
      <ChatProcessLine
        status="completed"
        title={`${getCompletedToolName(part)}已完成`}
        meta={[
          ...primaryMeta,
          formatToolBytes(part.resultBytes),
          formatToolDuration(part.durationMs),
        ]}
      >
        {getToolDetails(part, summary)}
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
