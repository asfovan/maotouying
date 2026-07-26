import { useMemo, useState } from "react"
import { ChevronDown, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"

interface DiffPreviewProps {
  diff: string
}

const COLLAPSE_LINE_THRESHOLD = 30
const COLLAPSE_INITIAL_LINES = 10

function getLineClass(line: string): string {
  if (line.startsWith("+") && !line.startsWith("+++")) {
    return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
  }
  if (line.startsWith("-") && !line.startsWith("---")) {
    return "bg-red-500/10 text-red-700 dark:text-red-300"
  }
  if (line.startsWith("@@")) {
    return "bg-muted text-emphasis"
  }
  return "text-muted-foreground"
}

export function DiffPreview({ diff }: DiffPreviewProps) {
  const [expanded, setExpanded] = useState(false)
  const lines = useMemo(() => diff.split("\n"), [diff])
  const shouldCollapse = lines.length > COLLAPSE_LINE_THRESHOLD
  const visibleLines = shouldCollapse && !expanded
    ? lines.slice(0, COLLAPSE_INITIAL_LINES)
    : lines
  const hiddenCount = lines.length - visibleLines.length

  return (
    <div className="overflow-hidden rounded-md border border-[#D6D3CC] bg-[#FAF9F5] dark:bg-background">
      <pre className="max-h-80 overflow-auto py-2 text-xs leading-5">
        {visibleLines.map((line, index) => (
          <div
            key={`${index}-${line.slice(0, 24)}`}
            className={`grid grid-cols-[3rem_minmax(0,1fr)] gap-2 px-2 ${getLineClass(line)}`}
          >
            <span className="select-none text-right text-muted-foreground/70">{index + 1}</span>
            <code className="whitespace-pre-wrap break-words">{line || " "}</code>
          </div>
        ))}
      </pre>
      {shouldCollapse ? (
        <div className="border-t border-[#D6D3CC] bg-[#EAEAE7] px-2 py-1 dark:bg-muted">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? <ChevronDown /> : <ChevronRight />}
            {expanded ? "收起" : `展开 ${hiddenCount} 行`}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
