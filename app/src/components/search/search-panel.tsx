import { useEffect, useState } from "react"
import { Search, RefreshCw } from "lucide-react"
import { ftsGetIndexStatus, ftsSearch, type FtsIndexStatus, type FtsSearchResult } from "@/commands/fts"
import { useIndexCase } from "@/hooks/use-index-case"
import { joinPath } from "@/lib/path-utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAppStore } from "@/stores/app-store"
import { useBackgroundTaskStore } from "@/stores/background-task-store"
import { showToast } from "@/stores/toast-store"
import { SearchResultItem } from "./search-result-item"

const FOLDER_FILTER_OPTIONS = [
  { label: "全部文件", value: "" },
  { label: "原始材料", value: "materials/" },
  { label: "草稿", value: "drafts/" },
  { label: "笔记", value: "notes/" },
  { label: "导出", value: "exports/" },
]

function formatIndexStatus(status: FtsIndexStatus | null) {
  if (!status) {
    return "索引状态尚未生成"
  }

  return `已索引 ${status.indexed_files}/${status.total_files} 个文件 · 待 OCR ${status.needs_ocr} 个`
}

function formatIndexedAt(lastIndexed: number | null) {
  if (!lastIndexed) {
    return "尚未完成索引"
  }

  return `最近一次索引：${new Date(lastIndexed * 1000).toLocaleString("zh-CN")}`
}

export function SearchPanel() {
  const currentCase = useAppStore((state) => state.currentCase)
  const searchQuery = useAppStore((state) => state.searchQuery)
  const setSearchQuery = useAppStore((state) => state.setSearchQuery)
  const setSelectedFile = useAppStore((state) => state.setSelectedFile)
  const setFileContent = useAppStore((state) => state.setFileContent)
  const tasks = useBackgroundTaskStore((state) => state.tasks)
  const { startIndexing } = useIndexCase()
  const [folderFilter, setFolderFilter] = useState("")
  const [indexStatus, setIndexStatus] = useState<FtsIndexStatus | null>(null)
  const [results, setResults] = useState<FtsSearchResult | null>(null)
  const [searching, setSearching] = useState(false)
  const [loadingStatus, setLoadingStatus] = useState(false)

  const isIndexing = tasks.some(
    (task) =>
      task.taskType === "index" &&
      task.sourceFilePath === currentCase?.path &&
      task.status === "running",
  )

  async function loadIndexStatus(casePath: string) {
    setLoadingStatus(true)
    try {
      setIndexStatus(await ftsGetIndexStatus(casePath))
    } catch (error) {
      setIndexStatus(null)
      showToast(`读取索引状态失败：${error instanceof Error ? error.message : String(error)}`, "error")
    } finally {
      setLoadingStatus(false)
    }
  }

  useEffect(() => {
    if (!currentCase) {
      setIndexStatus(null)
      setResults(null)
      return
    }

    void loadIndexStatus(currentCase.path)
  }, [currentCase?.path])

  async function handleSearch() {
    if (!currentCase) {
      showToast("请先打开案件", "error")
      return
    }

    const trimmedQuery = searchQuery.trim()
    if (!trimmedQuery) {
      setResults({
        matches: [],
        total: 0,
        truncated: false,
      })
      return
    }

    setSearching(true)
    try {
      const nextResults = await ftsSearch(
        currentCase.path,
        trimmedQuery,
        folderFilter || undefined,
      )
      setResults(nextResults)
    } catch (error) {
      showToast(`搜索失败：${error instanceof Error ? error.message : String(error)}`, "error")
    } finally {
      setSearching(false)
    }
  }

  async function handleRebuildIndex() {
    if (!currentCase) {
      return
    }

    try {
      await startIndexing(currentCase.path)
      await loadIndexStatus(currentCase.path)
      if (searchQuery.trim()) {
        await handleSearch()
      }
    } catch {
      // useIndexCase already reports the error.
    }
  }

  if (!currentCase) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-sm text-muted-foreground">
        请先打开案件
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-3 py-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          全文搜索
        </div>
      </div>

      <div className="space-y-4 overflow-y-auto p-3">
        <div className="space-y-3 rounded-2xl border bg-card p-3 shadow-sm">
          <div className="flex gap-2">
            <Input
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault()
                  void handleSearch()
                }
              }}
              placeholder="搜索案件内容"
            />
            <Button type="button" onClick={() => void handleSearch()} disabled={searching}>
              <Search className="h-4 w-4" />
              {searching ? "搜索中..." : "搜索"}
            </Button>
          </div>

          <div className="space-y-2">
            <div className="text-xs text-muted-foreground">范围</div>
            <select
              value={folderFilter}
              onChange={(event) => setFolderFilter(event.target.value)}
              className="h-8 w-full rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {FOLDER_FILTER_OPTIONS.map((option) => (
                <option key={option.value || "all"} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-3 text-xs text-muted-foreground shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div className="space-y-1">
              <div>{formatIndexStatus(indexStatus)}</div>
              <div>{formatIndexedAt(indexStatus?.last_indexed ?? null)}</div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleRebuildIndex()}
              disabled={isIndexing || loadingStatus}
            >
              <RefreshCw className={`h-4 w-4 ${isIndexing || loadingStatus ? "animate-spin" : ""}`} />
              {isIndexing ? "索引中..." : "重建索引"}
            </Button>
          </div>
          {(indexStatus?.needs_ocr ?? 0) > 0 && (
            <div className="mt-2 border-t pt-2 leading-relaxed">
              图片和扫描件无法直接读取文字，需先提取文本才能被搜索。在文件树中右键这类文件，选择「提取文本」即可触发，完成后重建索引。
            </div>
          )}
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between text-sm">
            <span className="font-medium text-foreground">
              {results ? `结果 ${results.total} 条` : "等待搜索"}
            </span>
            {results?.truncated ? (
              <span className="text-xs text-muted-foreground">已按上限截断显示</span>
            ) : null}
          </div>

          {results?.matches.length ? (
            <div className="space-y-3">
              {results.matches.map((match) => (
                <SearchResultItem
                  key={`${match.file_path}-${match.chunk_index}`}
                  match={match}
                  onOpen={() => {
                    const absolutePath = joinPath(currentCase.path, match.file_path)
                    setSelectedFile(absolutePath)
                    setFileContent("")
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
              输入关键词后开始搜索
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
