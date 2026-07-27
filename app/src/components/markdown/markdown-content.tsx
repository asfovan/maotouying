import { lazy, Suspense } from "react"
import { cn } from "@/lib/utils"

interface MarkdownContentProps {
  content: string
  preserveSoftBreaks?: boolean
  className?: string
}

const MarkdownContentRenderer = lazy(() =>
  import("@/components/markdown/markdown-content-renderer").then((module) => ({
    default: module.MarkdownContentRenderer,
  })),
)

export function MarkdownContent({
  content,
  preserveSoftBreaks = false,
  className,
}: MarkdownContentProps) {
  return (
    <Suspense
      fallback={
        <MarkdownContentFallback
          content={content}
          preserveSoftBreaks={preserveSoftBreaks}
          className={className}
        />
      }
    >
      <MarkdownContentRenderer
        content={content}
        preserveSoftBreaks={preserveSoftBreaks}
        className={className}
      />
    </Suspense>
  )
}

function MarkdownContentFallback({
  content,
  className,
}: MarkdownContentProps) {
  return (
    <div className={cn(
      "max-w-none",
      className ?? "space-y-4 text-sm leading-7 text-foreground",
    )}>
      <p className="whitespace-pre-wrap break-words">{content}</p>
    </div>
  )
}
