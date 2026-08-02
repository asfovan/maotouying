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
    <div className="flex items-start gap-3 rounded-xl border border-dashed border-[var(--skill-border-strong)] bg-[var(--skill-muted)] px-4 py-4">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-[var(--skill-border)] text-[var(--skill-muted-foreground)]">
        <SearchX className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0 pt-0.5">
        <p className="text-sm font-medium leading-5 text-[var(--skill-foreground)]">
          {result.summary?.trim() || "未返回匹配结果。"}
        </p>
        <p className="mt-1 text-xs leading-5 text-[var(--skill-muted-foreground)]">
          当前响应中没有可展示的匹配记录。请核对输入，或改用更宽泛的检索条件后重试。
        </p>
      </div>
    </div>
  )
}
