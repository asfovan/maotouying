import type { MessagePart } from "@/lib/message-parts"
import { FileOutputCard } from "@/components/chat/file-output-card"
import { PatchProposalCard } from "@/components/chat/patch-proposal-card"
import { TextPart } from "@/components/chat/parts/text-part"
import { ToolStatusBar } from "@/components/chat/parts/tool-status-bar"
import { TaskProgressInline } from "@/components/chat/parts/task-progress-inline"
import { AnalysisResultPart } from "@/components/chat/parts/analysis-result-part"
import { FolderSkillCoverageCard } from "@/components/chat/folder-skill-coverage-card"
import { MemoryUpdateCard } from "@/components/chat/memory-update-card"
import { PkulawResultPart } from "@/components/chat/parts/pkulaw-result-part"
import type { SkillExecutionMeta } from "@/stores/chat-store"
import { DocumentCoverageNotice } from "@/components/chat/parts/document-coverage-notice"

interface MessagePartsRendererProps {
  parts: MessagePart[]
  messageId: string
  skillMeta?: SkillExecutionMeta
}

export function hasRenderableParts(parts?: MessagePart[]): boolean {
  return Boolean(parts?.length)
}

export function MessagePartsRenderer({
  parts,
  messageId,
  skillMeta,
}: MessagePartsRendererProps) {
  const terminalBatchToolIds = new Set(
    parts.flatMap((part) => (
      part.type === "tool"
      && part.name === "run_batch_analysis"
      && (part.status === "completed" || part.status === "error")
        ? [part.toolCallId]
        : []
    )),
  )
  return (
    <div className="space-y-2">
      {parts.map((part, index) => {
        switch (part.type) {
          case "text":
            return <TextPart key={`text-${index}`} text={part.text} />
          case "tool":
            return <ToolStatusBar key={`tool-${part.toolCallId}`} part={part} />
          case "file":
            return <FileOutputCard key={`file-${part.path}-${index}`} part={part} />
          case "patch":
            return (
              <PatchProposalCard
                key={`patch-${part.patchId}`}
                part={part}
              />
            )
          case "memory_update":
            return <MemoryUpdateCard key={`memory-update-${part.revision}`} part={part} />
          case "task_progress":
            // While running this part owns the progress bar. Once the batch
            // tool has a terminal row, rendering both produces duplicate
            // "批量分析失败/已完成" messages for the same call.
            if (terminalBatchToolIds.has(part.taskId)) return null
            return <TaskProgressInline key={`task-${part.taskId}`} part={part} />
          case "analysis_result":
            return <AnalysisResultPart key={`analysis-${part.resultId}`} part={part} />
          case "folder_skill_coverage":
            return (
              <FolderSkillCoverageCard
                key={`folder-coverage-${part.coverage.taskId ?? index}`}
                part={part}
                messageId={messageId}
                skillMeta={skillMeta}
              />
            )
          case "document_coverage":
            return <DocumentCoverageNotice key={`document-coverage-${index}`} part={part} />
          case "pkulaw_result":
            return <PkulawResultPart key={`pkulaw-${part.command}-${index}`} part={part} />
          default:
            return <UnknownPartFallback key={`unknown-${index}`} part={part} />
        }
      })}
    </div>
  )
}

function UnknownPartFallback({ part }: { part: unknown }) {
  const summary = typeof part === "object" && part !== null && "summary" in part
    ? String((part as { summary?: unknown }).summary ?? "")
    : ""

  if (!summary.trim()) {
    return null
  }

  return <TextPart text={summary} />
}
