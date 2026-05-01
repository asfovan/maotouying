import { lazy, Suspense } from "react"

interface MarkdownContentProps {
  content: string
  preserveSoftBreaks?: boolean
}

const MarkdownContentRenderer = lazy(() =>
  import("@/components/markdown/markdown-content-renderer").then((module) => ({
    default: module.MarkdownContentRenderer,
  })),
)

export function MarkdownContent({
  content,
  preserveSoftBreaks = false,
}: MarkdownContentProps) {
  return (
    <Suspense
      fallback={
        <MarkdownContentFallback
          content={content}
          preserveSoftBreaks={preserveSoftBreaks}
        />
      }
    >
      <MarkdownContentRenderer
        content={content}
        preserveSoftBreaks={preserveSoftBreaks}
      />
    </Suspense>
  )
}

function MarkdownContentFallback({
  content,
}: Required<MarkdownContentProps>) {
  return (
    <div className="max-w-none space-y-4 text-sm leading-7 text-foreground">
      <p className="whitespace-pre-wrap break-words">{content}</p>
    </div>
  )
}
