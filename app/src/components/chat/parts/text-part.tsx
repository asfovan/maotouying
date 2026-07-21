import { MarkdownContent } from "@/components/markdown/markdown-content"

export function TextPart({ text }: { text: string }) {
  if (!text.trim()) {
    return null
  }

  return (
    <div className="assistant-response-bubble rounded-lg bg-[#F2EEE6] px-3 py-2 text-sm text-foreground">
      <MarkdownContent content={text} />
    </div>
  )
}
