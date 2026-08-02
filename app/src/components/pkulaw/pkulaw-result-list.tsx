import { SearchX } from "lucide-react"
import { PkulawResultCard } from "@/components/pkulaw/pkulaw-result-card"
import type { PkulawNormalizedResult, PkulawResultItem } from "@/lib/pkulaw-mcp-types"
import type { SaveTarget } from "@/lib/save-target"

export function PkulawResultList({
  result,
  onSaveItem,
  saveDisabled = false,
}: {
  result: PkulawNormalizedResult
  onSaveItem?: (item: PkulawResultItem, target: SaveTarget) => void
  saveDisabled?: boolean
}) {
  if (result.items.length > 0) {
    return (
      <div>
        {result.items.map((item, index) => (
          <PkulawResultCard
            key={`${item.id}-${index}`}
            item={item}
            onSaveDraft={onSaveItem ? () => onSaveItem(item, "drafts") : undefined}
            onSaveNote={onSaveItem ? () => onSaveItem(item, "notes") : undefined}
            saveDisabled={saveDisabled}
          />
        ))}
      </div>
    )
  }

  if (result.rawFallback) {
    return (
      <PkulawResultCard
        item={{
          id: "pkulaw-fallback",
          title: "北大法宝返回结果",
          content: result.rawFallback,
        }}
      />
    )
  }

  return (
    <div className="flex min-h-48 flex-col items-center justify-center gap-2 rounded-[18px] border border-dashed border-[var(--skill-border-strong)] px-6 text-center text-sm text-muted-foreground">
      <SearchX className="size-5" />
      未返回匹配结果
    </div>
  )
}
