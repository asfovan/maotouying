import { joinPath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { SearchResultItem } from "./search-result-item"
import { useSearchView } from "./search-view-context"

export function SearchPanel() {
  const openFileTab = useAppStore((state) => state.openFileTab)
  const setFileContent = useAppStore((state) => state.setFileContent)
  const { currentCase, searchQuery, results } = useSearchView()

  if (!currentCase) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-sm text-muted-foreground">
        请先打开案件
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b px-3 py-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          搜索结果
        </div>
        <div className="mt-1 flex items-center justify-between gap-2 text-sm">
          <span className="font-medium text-foreground">
            {results ? `结果 ${results.total} 条` : "等待搜索"}
          </span>
          {results?.truncated ? (
            <span className="text-xs text-muted-foreground">已按上限截断显示</span>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {results?.matches.length ? (
          <div className="space-y-3">
            {results.matches.map((match) => (
              <SearchResultItem
                key={`${match.file_path}-${match.chunk_index}`}
                match={match}
                onOpen={() => {
                  const absolutePath = joinPath(currentCase.path, match.file_path)
                  if (openFileTab(absolutePath)) {
                    setFileContent("")
                  }
                }}
              />
            ))}
          </div>
        ) : results ? (
          <div className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            未找到相关内容
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            {searchQuery.trim() ? "请在中间顶部执行搜索" : "请在中间顶部输入关键词"}
          </div>
        )}
      </div>
    </div>
  )
}
