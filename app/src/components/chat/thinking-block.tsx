import { Button } from "@/components/ui/button"
import { useState } from "react"
import { Brain, ChevronDown, ChevronRight } from "lucide-react"
import { MarkdownContent } from "@/components/markdown/markdown-content"
import { cn } from "@/lib/utils"
import type { ThinkingBlock as ThinkingBlockData } from "@/lib/llm-providers"

interface ThinkingBlockProps {
  blocks: ThinkingBlockData[]
  defaultExpanded?: boolean
  className?: string
}

const REDACTED_PLACEHOLDER = "（已隐藏的思考片段）"

export function ThinkingBlock({ blocks, defaultExpanded = false, className }: ThinkingBlockProps) {
  const [expanded, setExpanded] = useState(defaultExpanded)

  if (!blocks.length) return null

  const text = blocks
    .map((block) => (block.type === "thinking" ? block.thinking : REDACTED_PLACEHOLDER))
    .filter(Boolean)
    .join("\n\n")

  const charCount = text.length
  const hasText = charCount > 0
  const label = hasText ? `深度思考 · ${charCount} 字` : "深度思考 · 已开启"

  return (
    <div
      className={cn(
        "rounded-md border border-border/60 bg-muted/40 text-xs text-muted-foreground",
        className,
      )}
    >
      {hasText ? (
        <Button unstyled
          variant="ghost"
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left font-mono uppercase tracking-wide hover:text-foreground"
          aria-expanded={expanded}
        >
          {expanded ? (
            <ChevronDown className="h-3 w-3" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3 w-3" aria-hidden="true" />
          )}
          <Brain className="h-3 w-3" aria-hidden="true" />
          <span>{label}</span>
        </Button>
      ) : (
        <div className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left font-mono uppercase tracking-wide">
          <Brain className="h-3 w-3" aria-hidden="true" />
          <span>{label}</span>
        </div>
      )}
      {hasText && expanded && (
        <div className="border-t border-border/60 px-3 py-2 text-[13px] normal-case leading-6 text-foreground/80">
          <MarkdownContent content={text} preserveSoftBreaks />
        </div>
      )}
    </div>
  )
}
