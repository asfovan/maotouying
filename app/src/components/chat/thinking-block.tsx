import { Brain } from "lucide-react"
import { MarkdownContent } from "@/components/markdown/markdown-content"
import { ChatProcessLine } from "@/components/chat/blocks/chat-process-line"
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
  if (!blocks.length) return null

  const text = blocks
    .map((block) => (block.type === "thinking" ? block.thinking : REDACTED_PLACEHOLDER))
    .filter(Boolean)
    .join("\n\n")

  const charCount = text.length
  // Providers routinely emit an empty reasoning block; announcing "已开启" with
  // nothing behind it is a row of noise on every message, so drop it.
  if (charCount === 0) return null

  return (
    <div className={cn("text-xs", className)}>
      <ChatProcessLine
        status="neutral"
        icon={Brain}
        title={labelPrefix}
        meta={[`${charCount.toLocaleString()} 字`]}
        defaultOpen={defaultExpanded}
      >
        {charCount > 0 ? (
          <MarkdownContent
            className="space-y-2 text-[12px] font-normal leading-[1.5] text-muted-foreground [&_a]:text-muted-foreground [&_b]:font-normal [&_blockquote]:text-muted-foreground [&_h1]:text-[12px] [&_h1]:font-normal [&_h1]:leading-[1.5] [&_h2]:text-[12px] [&_h2]:font-normal [&_h2]:leading-[1.5] [&_h3]:text-[12px] [&_h3]:font-normal [&_h3]:leading-[1.5] [&_pre]:text-[12px] [&_pre]:font-normal [&_pre]:leading-[1.5] [&_strong]:font-normal [&_table]:text-[12px] [&_table]:font-normal [&_table]:leading-[1.5] [&_th]:font-normal"
            content={text}
            preserveSoftBreaks
          />
        ) : null}
      </ChatProcessLine>
    </div>
  )
}
