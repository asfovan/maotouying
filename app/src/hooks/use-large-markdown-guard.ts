import { useMemo } from "react"
import {
  estimateMarkdownComplexity,
  shouldUseLargeMarkdownPreview,
  type MarkdownComplexity,
} from "@/lib/large-markdown"

export interface LargeMarkdownGuard {
  complexity: MarkdownComplexity | null
  isOversized: boolean
}

/**
 * 超大 Markdown 的统一降级判定。
 *
 * 两处必须共用同一份判定，否则会重演"只给其中一个编辑器接了降级"的问题：
 * `drafts/` 下的文件走 `DraftEditor`、其余走 `MarkdownEditor`，而整理稿恰好
 * 是唯一会产生超大文档的入口。
 *
 * **不看是否处于编辑态**：编辑模式的渲染成本更高（实测 38,004 节点下
 * Milkdown 需 11.6 秒、分块预览仅 260 ms），因此编辑态更需要降级，
 * 而不是绕开它。
 */
export function useLargeMarkdownGuard(filePath: string, content: string): LargeMarkdownGuard {
  const isMarkdownFile = /\.md$/i.test(filePath)
  const complexity = useMemo(
    () => (isMarkdownFile ? estimateMarkdownComplexity(content) : null),
    [content, isMarkdownFile],
  )
  return {
    complexity,
    isOversized: Boolean(complexity && shouldUseLargeMarkdownPreview(complexity)),
  }
}
