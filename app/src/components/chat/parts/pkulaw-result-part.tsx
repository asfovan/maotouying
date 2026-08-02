import { Scale } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { PkulawResultList } from "@/components/pkulaw/pkulaw-result-list"
import type { MessagePart } from "@/lib/message-parts"

export function PkulawResultPart({
  part,
}: {
  part: Extract<MessagePart, { type: "pkulaw_result" }>
}) {
  return (
    <section className="overflow-hidden rounded-[18px] border border-[#E2DFD8] bg-[#FAF9F5] shadow-[0_2px_8px_rgb(37_38_34/5%)] dark:border-border dark:bg-card">
      <header className="flex items-start justify-between gap-3 border-b border-[#E7E4DB] px-4 py-3 dark:border-border">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Scale className="size-4 text-[#566B5F]" />
            <h3 className="text-sm font-semibold">{part.title}</h3>
            <Badge variant="muted" size="xs">北大法宝</Badge>
          </div>
          <p className="mt-1 break-words text-xs leading-5 text-muted-foreground">
            {part.querySummary}
          </p>
        </div>
        <code className="shrink-0 rounded-full bg-[#EEEEEA] px-2 py-1 text-[10px] text-muted-foreground dark:bg-muted">
          {part.command}
        </code>
      </header>
      <div className="p-3">
        <PkulawResultList result={part.result} />
      </div>
    </section>
  )
}
