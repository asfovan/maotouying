import { memo, useEffect, useMemo, useRef, useState } from "react"
import { Search } from "lucide-react"
import { MarkdownContentRenderer } from "@/components/markdown/markdown-content-renderer"
import { Button } from "@/components/ui/button"
import {
  findMarkdownPreviewChunk,
  formatDocumentScale,
  splitMarkdownIntoPreviewChunks,
  type MarkdownComplexity,
} from "@/lib/large-markdown"

interface LargeMarkdownPreviewProps {
  content: string
  complexity: MarkdownComplexity
}

/**
 * 已加载分块必须 memo。
 *
 * `MarkdownContentRenderer` 内部的 `useMemo` 只挡住了字符串预处理，
 * `ReactMarkdown` 本身每次渲染都会重新解析并重建整棵 DOM。没有这层
 * memo 时，任何一次父级重渲染（展开/折叠侧边栏、滚动改变 activeChunkIndex、
 * 上层 store 变化）都要把当前三块约 4,500 个节点全部重解析一遍——实测
 * 单次 228 ms，直接表现为整个工作台卡顿。
 *
 * `chunk.content` 由 `useMemo(..., [content])` 产出，文档不变时引用稳定，
 * 因此这层 memo 能真正命中。
 */
const PreviewChunkBody = memo(function PreviewChunkBody({ content }: { content: string }) {
  return <MarkdownContentRenderer content={content} />
})

export function LargeMarkdownPreview({ content, complexity }: LargeMarkdownPreviewProps) {
  const chunks = useMemo(() => splitMarkdownIntoPreviewChunks(content), [content])
  const [activeChunkIndex, setActiveChunkIndex] = useState(0)
  const [query, setQuery] = useState("")
  const [searchMessage, setSearchMessage] = useState("")
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const chunkRefs = useRef<Array<HTMLDivElement | null>>([])
  const programmaticJumpRef = useRef(false)

  useEffect(() => {
    setActiveChunkIndex(0)
    setQuery("")
    setSearchMessage("")
  }, [content])

  useEffect(() => {
    const root = scrollRef.current
    if (!root || typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver((entries) => {
      if (programmaticJumpRef.current) return
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((left, right) => Math.abs(left.boundingClientRect.top) - Math.abs(right.boundingClientRect.top))
      const index = Number((visible[0]?.target as HTMLElement | undefined)?.dataset.chunkIndex)
      if (Number.isInteger(index)) setActiveChunkIndex(index)
    }, {
      root,
      rootMargin: "700px 0px",
      threshold: 0.01,
    })
    for (const element of chunkRefs.current) {
      if (element) observer.observe(element)
    }
    return () => observer.disconnect()
  }, [chunks.length])

  function jumpToChunk(index: number) {
    programmaticJumpRef.current = true
    setActiveChunkIndex(index)
    globalThis.requestAnimationFrame(() => {
      chunkRefs.current[index]?.scrollIntoView({ block: "start" })
      globalThis.setTimeout(() => { programmaticJumpRef.current = false }, 120)
    })
  }

  function handleSearch() {
    const target = findMarkdownPreviewChunk(chunks, query, activeChunkIndex)
    if (target === null) {
      setSearchMessage(query.trim() ? "未找到匹配内容" : "请输入搜索内容")
      return
    }
    // 不报"第几块"：分块是我们的实现单位，用户只需要知道跳到了文档的哪个位置。
    setSearchMessage(`已跳转到全文约 ${Math.round((target / chunks.length) * 100)}% 处`)
    jumpToChunk(target)
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#FAF9F5]">
      <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs leading-5 text-amber-900">
        这份文档篇幅很大（{formatDocumentScale(complexity.approximateCharacters)}），编辑会让软件卡住，因此只能阅读、不能修改。用下面的搜索框可以查找全文任意内容。
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        <div className="flex min-w-56 flex-1 items-center gap-2 rounded-md border bg-white px-2">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") handleSearch()
            }}
            aria-label="搜索文档全文"
            placeholder="输入关键词，搜索全文内容"
            className="h-8 min-w-0 flex-1 bg-transparent text-xs outline-none"
          />
        </div>
        <Button type="button" variant="outline" size="sm" onClick={handleSearch}>
          查找下一个
        </Button>
        {searchMessage ? <span className="text-xs text-muted-foreground">{searchMessage}</span> : null}
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto px-6 py-5">
        <div className="mx-auto max-w-none space-y-4">
          {chunks.map((chunk) => {
            const loaded = Math.abs(chunk.index - activeChunkIndex) <= 1
            return (
              <div
                key={`${chunk.startLine}-${chunk.endLine}`}
                ref={(element) => { chunkRefs.current[chunk.index] = element }}
                data-chunk-index={chunk.index}
                data-loaded={loaded ? "true" : "false"}
                style={loaded ? undefined : { minHeight: `${chunk.estimatedHeightPx}px` }}
              >
                {loaded ? (
                  <PreviewChunkBody content={chunk.content} />
                ) : (
                  <div
                    aria-label="这一段内容会在滚动到此处时显示"
                    className="rounded-lg border border-dashed bg-muted/15"
                    style={{ minHeight: `${chunk.estimatedHeightPx}px` }}
                  />
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
