import { Button } from "@/components/ui/button"
import { Fragment } from "react"
import { FileText } from "lucide-react"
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
    <Button unstyled
      variant="ghost"
      type="button"
      onClick={onOpen}
      className="w-full rounded-2xl border bg-card p-3 text-left shadow-sm transition-colors hover:border-primary/40 hover:bg-surface-hover"
    >
      <div className="flex items-center gap-2 text-sm font-medium text-foreground">
        <FileText className="h-4 w-4 shrink-0 text-emphasis" />
        <span className="truncate">{match.file_path}</span>
      </div>
      <div className="mt-2 text-sm leading-6 text-muted-foreground">
        {renderHighlightedSnippet(match.snippet)}
      </div>
    </Button>
  )
}
