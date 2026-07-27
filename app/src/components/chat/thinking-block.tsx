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
import type { ProviderId } from "@/lib/zhenguo-models"

interface ThinkingBlockProps {
  blocks: ThinkingBlockData[]
  defaultExpanded?: boolean
  className?: string
  labelPrefix?: string
}

const REDACTED_PLACEHOLDER = "（已隐藏的思考片段）"

export function getThinkingBlockLabelPrefix(providerId?: ProviderId): string {
  if (providerId === "openai" || providerId === "anthropic") {
    return "推理过程"
  }
  if (providerId === "minimax") {
    return "思考过程"
  }
  return "深度思考"
}

export function ThinkingBlock({
  blocks,
  defaultExpanded = false,
  className,
  labelPrefix = "深度思考",
}: ThinkingBlockProps) {
  const [expanded, setExpanded] = useState(defaultExpanded)

  if (!blocks.length) return null

  const text = blocks
    .map((block) => (block.type === "thinking" ? block.thinking : REDACTED_PLACEHOLDER))
    .filter(Boolean)
    .join("\n\n")

  const charCount = text.length
  const hasText = charCount > 0
  const label = hasText ? `${labelPrefix} · ${charCount} 字` : `${labelPrefix} · 已开启`

  return (
    <div
      className={cn(
        "space-y-2 text-[12px] font-normal leading-[1.5] text-muted-foreground",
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
          className="w-fit rounded-md px-1.5 py-1 font-mono text-[12px] font-normal leading-[1.5] uppercase tracking-wide transition-colors hover:bg-[#EEEEEA]"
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
        <Marker className="w-fit gap-1.5 font-mono text-[12px] font-normal leading-[1.5] uppercase tracking-wide">
          <MarkerIcon className="size-3">
            <Brain className="size-3" />
          </MarkerIcon>
          <MarkerContent>{label}</MarkerContent>
        </Marker>
      )}
      {hasText && expanded && (
        <div className="border-l border-border pl-3 text-[12px] font-normal normal-case leading-[1.5] text-muted-foreground">
          <MarkdownContent
            className="space-y-2 text-[12px] font-normal leading-[1.5] text-muted-foreground [&_a]:text-muted-foreground [&_b]:font-normal [&_blockquote]:text-muted-foreground [&_h1]:text-[12px] [&_h1]:font-normal [&_h1]:leading-[1.5] [&_h2]:text-[12px] [&_h2]:font-normal [&_h2]:leading-[1.5] [&_h3]:text-[12px] [&_h3]:font-normal [&_h3]:leading-[1.5] [&_pre]:text-[12px] [&_pre]:font-normal [&_pre]:leading-[1.5] [&_strong]:font-normal [&_table]:text-[12px] [&_table]:font-normal [&_table]:leading-[1.5] [&_th]:font-normal"
            content={text}
            preserveSoftBreaks
          />
        </div>
      )}
    </div>
  )
}
