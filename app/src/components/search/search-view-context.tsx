import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react"
import {
  ftsGetIndexStatus,
  ftsSearch,
  type FtsIndexStatus,
  type FtsSearchResult,
} from "@/commands/fts"
import { useIndexCase } from "@/hooks/use-index-case"
import { useAppStore } from "@/stores/app-store"
import { useBackgroundTaskStore } from "@/stores/background-task-store"
import { showToast } from "@/stores/toast-store"
import type { Case } from "@/types/case"

export const SEARCH_FOLDER_FILTER_OPTIONS = [
  { label: "全部文件", value: "" },
  { label: "原始材料", value: "materials/" },
  { label: "草稿", value: "drafts/" },
  { label: "笔记", value: "notes/" },
  { label: "导出", value: "exports/" },
]

export function formatSearchIndexStatus(status: FtsIndexStatus | null) {
  if (!status) {
    return "索引状态尚未生成"
  }

  return `已索引 ${status.indexed_files}/${status.total_files} 个文件 · 搜索待 OCR ${status.needs_ocr} 个`
}

export function formatSearchIndexedAt(lastIndexed: number | null) {
  if (!lastIndexed) {
    return "尚未完成索引"
  }

  return `最近一次索引：${new Date(lastIndexed * 1000).toLocaleString("zh-CN")}`
}

interface SearchViewContextValue {
  currentCase: Case | null
  searchQuery: string
  setSearchQuery: (query: string) => void
  folderFilter: string
  setFolderFilter: (value: string) => void
  indexStatus: FtsIndexStatus | null
  results: FtsSearchResult | null
  searching: boolean
  loadingStatus: boolean
  isIndexing: boolean
  handleSearch: () => Promise<void>
  handleRebuildIndex: () => Promise<void>
}

const SearchViewContext = createContext<SearchViewContextValue | null>(null)

export function SearchViewProvider({ children }: { children: ReactNode }) {
  const activeView = useAppStore((state) => state.activeView)
  const currentCase = useAppStore((state) => state.currentCase)
  const searchQuery = useAppStore((state) => state.searchQuery)
  const setSearchQuery = useAppStore((state) => state.setSearchQuery)
  const dataVersion = useAppStore((state) => state.dataVersion)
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
    setFolderFilter("")
    setIndexStatus(null)
    setResults(null)
    setSearching(false)
    setLoadingStatus(false)
  }, [currentCase?.path])

  useEffect(() => {
    if (!currentCase || activeView !== "search") {
      return
    }

    void loadIndexStatus(currentCase.path)
  }, [activeView, currentCase?.path, dataVersion])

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
      if (!indexStatus || indexStatus.total_files === 0) {
        await startIndexing(currentCase.path)
        await loadIndexStatus(currentCase.path)
      }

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

  return (
    <SearchViewContext.Provider
      value={{
        currentCase,
        searchQuery,
        setSearchQuery,
        folderFilter,
        setFolderFilter,
        indexStatus,
        results,
        searching,
        loadingStatus,
        isIndexing,
        handleSearch,
        handleRebuildIndex,
      }}
    >
      {children}
    </SearchViewContext.Provider>
  )
}

export function useSearchView() {
  const context = useContext(SearchViewContext)

  if (!context) {
    throw new Error("useSearchView must be used within SearchViewProvider")
  }

  return context
}
