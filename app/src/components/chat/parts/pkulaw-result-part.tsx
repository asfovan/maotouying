import { Scale } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { ChatResultCard } from "@/components/chat/blocks/chat-result-card"
import { PkulawResultList } from "@/components/pkulaw/pkulaw-result-list"
import type { MessagePart } from "@/lib/message-parts"

export function PkulawResultPart({
  part,
}: {
  part: Extract<MessagePart, { type: "pkulaw_result" }>
}) {
  return (
    <ChatResultCard
      icon={Scale}
      title={part.title}
      headerMeta={
        <>
          <Badge variant="muted" size="xs">北大法宝</Badge>
          <code className="rounded-full bg-card px-2 py-1 text-[10px] text-muted-foreground">
            {part.command}
          </code>
        </>
      }
      subtitle={part.querySummary}
    >
      <PkulawResultList result={part.result} />
    </ChatResultCard>
  )
}
