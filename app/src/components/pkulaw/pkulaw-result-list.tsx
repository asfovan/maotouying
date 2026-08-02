import { useEffect, useRef, useState } from "react"
import { SearchX } from "lucide-react"
import { PkulawResultCard } from "@/components/pkulaw/pkulaw-result-card"
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination"
import type { PkulawNormalizedResult, PkulawResultItem } from "@/lib/pkulaw-mcp-types"
import type { SaveTarget } from "@/lib/save-target"

export const PKULAW_RESULT_PAGE_SIZE = 5

function emptyStateCopy(summary: string | undefined) {
  const source = summary?.trim() ?? ""
  if (/(?:额度|配额|余额不足|调用次数|quota|insufficient.{0,16}(?:credit|balance)|exceed.{0,16}(?:quota|limit))/i.test(source)) {
    return {
      title: "北大法宝调用额度不足",
      description: "请前往北大法宝控制台检查套餐或调用余额，补充额度后再试。",
    }
  }
  if (/^(?:调用失败)：/.test(source)) {
    return {
      title: "北大法宝调用未完成",
      description: "请检查北大法宝 Token、服务权限、套餐额度或网络状态后重试。",
    }
  }
  if (/^(?:参数规划失败)：/.test(source)) {
    return {
      title: "未能生成有效的检索条件",
      description: "请调整查询描述，明确需要检索的法规、法条、案号或案例事实后重试。",
    }
  }
  return {
    title: source || "未返回匹配结果。",
    description: "当前响应中没有可展示的匹配记录。请核对输入，或改用更宽泛的检索条件后重试。",
  }
}

export function buildPkulawPaginationItems(
  currentPage: number,
  pageCount: number,
): Array<number | "ellipsis"> {
  const activePage = Math.min(Math.max(1, currentPage), pageCount)
  if (pageCount <= 7) {
    return Array.from({ length: pageCount }, (_, index) => index + 1)
  }
  if (activePage <= 4) {
    return [1, 2, 3, 4, 5, "ellipsis", pageCount]
  }
  if (activePage >= pageCount - 3) {
    return [1, "ellipsis", pageCount - 4, pageCount - 3, pageCount - 2, pageCount - 1, pageCount]
  }
  return [1, "ellipsis", activePage - 1, activePage, activePage + 1, "ellipsis", pageCount]
}

export function PkulawResultList({
  result,
  onSaveItem,
  saveDisabled = false,
}: {
  result: PkulawNormalizedResult
  onSaveItem?: (item: PkulawResultItem, target: SaveTarget) => void
  saveDisabled?: boolean
}) {
  const [currentPage, setCurrentPage] = useState(1)
  const listRef = useRef<HTMLDivElement>(null)
  const pageCount = Math.max(1, Math.ceil(result.items.length / PKULAW_RESULT_PAGE_SIZE))
  const activePage = Math.min(currentPage, pageCount)
  const loadedCountLabel = result.total && result.total > result.items.length
    ? `已加载 ${result.items.length} 条`
    : `共 ${result.items.length} 条`

  useEffect(() => {
    setCurrentPage(1)
  }, [result])

  function changePage(page: number) {
    const nextPage = Math.min(Math.max(1, page), pageCount)
    if (nextPage === activePage) return
    setCurrentPage(nextPage)
    requestAnimationFrame(() => {
      listRef.current?.scrollIntoView({ block: "start", behavior: "auto" })
    })
  }

  if (result.items.length > 0) {
    const pageStart = (activePage - 1) * PKULAW_RESULT_PAGE_SIZE
    const visibleItems = result.items.slice(pageStart, pageStart + PKULAW_RESULT_PAGE_SIZE)
    const paginationItems = buildPkulawPaginationItems(activePage, pageCount)
    return (
      <div ref={listRef}>
        <div>
          {visibleItems.map((item, index) => (
            <PkulawResultCard
              key={`${item.id}-${pageStart + index}`}
              item={item}
              onSaveDraft={onSaveItem ? () => onSaveItem(item, "drafts") : undefined}
              onSaveNote={onSaveItem ? () => onSaveItem(item, "notes") : undefined}
              saveDisabled={saveDisabled}
            />
          ))}
        </div>
        {pageCount > 1 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--skill-border)] px-2 pt-2.5 pb-1 sm:px-3">
            <span className="text-[11px] tabular-nums text-[var(--skill-muted-foreground)]">
              第 {activePage} / {pageCount} 页 · {loadedCountLabel}
            </span>
            <Pagination className="mx-0 w-auto" aria-label="北大法宝检索结果分页">
              <PaginationContent className="gap-1">
                <PaginationItem>
                  <PaginationPrevious
                    href="#"
                    text="上一页"
                    aria-disabled={activePage === 1}
                    tabIndex={activePage === 1 ? -1 : undefined}
                    className={activePage === 1 ? "pointer-events-none opacity-40" : undefined}
                    onClick={(event) => {
                      event.preventDefault()
                      changePage(activePage - 1)
                    }}
                  />
                </PaginationItem>
                {paginationItems.map((item, index) => (
                  <PaginationItem key={`${item}-${index}`}>
                    {item === "ellipsis" ? (
                      <PaginationEllipsis />
                    ) : (
                      <PaginationLink
                        href="#"
                        size="icon-sm"
                        isActive={item === activePage}
                        aria-label={`转到第 ${item} 页`}
                        onClick={(event) => {
                          event.preventDefault()
                          changePage(item)
                        }}
                      >
                        {item}
                      </PaginationLink>
                    )}
                  </PaginationItem>
                ))}
                <PaginationItem>
                  <PaginationNext
                    href="#"
                    text="下一页"
                    aria-disabled={activePage === pageCount}
                    tabIndex={activePage === pageCount ? -1 : undefined}
                    className={activePage === pageCount ? "pointer-events-none opacity-40" : undefined}
                    onClick={(event) => {
                      event.preventDefault()
                      changePage(activePage + 1)
                    }}
                  />
                </PaginationItem>
              </PaginationContent>
            </Pagination>
          </div>
        ) : null}
      </div>
    )
  }

  if (result.rawFallback) {
    return (
      <PkulawResultCard
        item={{
          id: "pkulaw-fallback",
          title: "北大法宝返回结果",
          content: result.rawFallback,
        }}
      />
    )
  }

  const emptyState = emptyStateCopy(result.summary)

  return (
    <div className="flex items-start gap-3 rounded-xl border border-dashed border-[var(--skill-border-strong)] bg-[var(--skill-muted)] px-4 py-4">
      <span className="flex size-8 shrink-0 items-center justify-center text-[var(--skill-muted-foreground)]">
        <SearchX className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0 pt-0.5">
        <p className="text-sm font-medium leading-5 text-[var(--skill-foreground)]">
          {emptyState.title}
        </p>
        <p className="mt-1 text-xs leading-5 text-[var(--skill-muted-foreground)]">
          {emptyState.description}
        </p>
      </div>
    </div>
  )
}
