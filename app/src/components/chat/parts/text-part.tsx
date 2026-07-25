import { MarkdownContent } from "@/components/markdown/markdown-content"

export function TextPart({ text }: { text: string }) {
  if (!text.trim()) {
    return null
  }

  return (
    <div className="min-w-0 text-sm leading-7 text-foreground">
      <MarkdownContent content={text} />
    </div>
  )
}
