import { Button } from "@/components/ui/button"
import { FileTypeIcon } from "@/components/ui/file-type-icon"
import { Fragment } from "react"
import type { FtsChunkMatch } from "@/commands/fts"

interface SearchResultItemProps {
  match: FtsChunkMatch
  onOpen: () => void
}

function renderHighlightedSnippet(snippet: string) {
  return snippet.split(/\*\*(.*?)\*\*/g).map((part, index) => {
    if (index % 2 === 1) {
      return (
        <mark key={`${part}-${index}`} className="rounded bg-amber-200/70 px-0.5 text-inherit">
          {part}
        </mark>
      )
    }

    return <Fragment key={`${part}-${index}`}>{part}</Fragment>
  })
}

export function SearchResultItem({ match, onOpen }: SearchResultItemProps) {
  return (
    <div className="border-b border-[var(--skill-border)] py-0.5 last:border-b-0">
      <Button
        unstyled
        type="button"
        onClick={onOpen}
        aria-label={`预览搜索结果文件 ${match.file_path}`}
        className="group w-full rounded-xl px-2 py-3 text-left transition-colors hover:bg-[var(--skill-muted)] sm:px-3"
      >
        <div className="flex items-center gap-2 text-sm font-medium text-[var(--skill-foreground)]">
          <FileTypeIcon filePath={match.file_path} className="size-4" />
          <span className="min-w-0 flex-1 truncate">{match.file_path}</span>
          <span className="shrink-0 text-[10px] font-normal text-[var(--skill-muted-foreground)] opacity-0 transition-opacity group-hover:opacity-100">
            预览
          </span>
        </div>
        <div className="mt-1.5 line-clamp-3 text-sm leading-6 text-[var(--skill-muted-foreground)]">
          {renderHighlightedSnippet(match.snippet)}
        </div>
      </Button>
    </div>
  )
}
