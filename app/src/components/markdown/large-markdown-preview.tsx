import { useEffect, useMemo, useRef, useState } from "react"
import { Search } from "lucide-react"
import { MarkdownContentRenderer } from "@/components/markdown/markdown-content-renderer"
import { Button } from "@/components/ui/button"
import {
  findMarkdownPreviewChunk,
  splitMarkdownIntoPreviewChunks,
  type MarkdownComplexity,
} from "@/lib/large-markdown"

interface LargeMarkdownPreviewProps {
  content: string
  complexity: MarkdownComplexity
}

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
    setSearchMessage(`已跳转到第 ${target + 1}/${chunks.length} 块`)
    jumpToChunk(target)
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#FAF9F5]">
      <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs leading-5 text-amber-900">
        文档规模约 {complexity.estimatedNodes.toLocaleString("zh-CN")} 个渲染节点，已自动使用只读分块预览（{chunks.length} 块），避免大型文档阻塞工作台。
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
            aria-label="搜索大型文档"
            placeholder="搜索全文并跳转到尚未加载的分块"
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
                  <MarkdownContentRenderer content={chunk.content} />
                ) : (
                  <div
                    aria-label={`文档分块 ${chunk.index + 1} 尚未加载`}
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
