import type { MessagePart } from "@/lib/message-parts"
import { FileOutputCard } from "@/components/chat/file-output-card"
import { PatchProposalCard } from "@/components/chat/patch-proposal-card"
import { TextPart } from "@/components/chat/parts/text-part"
import { ToolStatusBar } from "@/components/chat/parts/tool-status-bar"
import { TaskProgressInline } from "@/components/chat/parts/task-progress-inline"

interface MessagePartsRendererProps {
  parts: MessagePart[]
  onRegenerate?: () => void
}

export function hasRenderableParts(parts?: MessagePart[]): boolean {
  return Boolean(
    parts?.some((part) => part.type !== "tool" || part.status !== "completed"),
  )
}

export function MessagePartsRenderer({
  parts,
  onRegenerate,
}: MessagePartsRendererProps) {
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
                onRegenerate={onRegenerate}
              />
            )
          case "task_progress":
            return <TaskProgressInline key={`task-${part.taskId}`} part={part} />
          default:
            return null
        }
      })}
    </div>
  )
}
