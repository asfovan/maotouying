import { Button } from "@/components/ui/button"
import { useState } from "react"
import { Brain, ChevronDown, ChevronRight } from "lucide-react"
import { MarkdownContent } from "@/components/markdown/markdown-content"
import {
  Marker,
  MarkerContent,
  MarkerIcon,
} from "@/components/ui/marker"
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
        "space-y-2 text-xs text-muted-foreground",
        className,
      )}
    >
      {hasText ? (
        <Marker
          render={
            <Button unstyled
              variant="ghost"
              type="button"
              onClick={() => setExpanded((value) => !value)}
              aria-expanded={expanded}
            />
          }
          className="w-fit rounded-md px-1.5 py-1 font-mono text-[11px] uppercase tracking-wide transition-colors hover:bg-[#EEEEEA] hover:text-foreground"
        >
          <MarkerIcon className="size-3">
            <Brain className="size-3" />
          </MarkerIcon>
          <MarkerContent>{label}</MarkerContent>
          {expanded ? (
            <ChevronDown className="size-3" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-3" aria-hidden="true" />
          )}
        </Marker>
      ) : (
        <Marker className="w-fit gap-1.5 font-mono text-[11px] uppercase tracking-wide">
          <MarkerIcon className="size-3">
            <Brain className="size-3" />
          </MarkerIcon>
          <MarkerContent>{label}</MarkerContent>
        </Marker>
      )}
      {hasText && expanded && (
        <div className="border-l border-border pl-3 text-[13px] normal-case leading-6 text-foreground/80">
          <MarkdownContent content={text} preserveSoftBreaks />
        </div>
      )}
    </div>
  )
}
