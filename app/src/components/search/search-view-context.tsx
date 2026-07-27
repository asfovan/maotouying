import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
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
import { toAppError } from "@/lib/app-error"
import { normalizePath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { useBackgroundTaskStore } from "@/stores/background-task-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import type { Case } from "@/types/case"
import {
  buildSearchDirectoryTree,
  collectSearchDirectoryPaths,
  createSearchSubmission,
  haveSearchConditionsChanged,
  isLatestSearchRequest,
  type SearchDirectoryNode,
  type SearchSubmission,
} from "./search-utils"

export function formatSearchIndexedAt(lastIndexed: number | null) {
  if (!lastIndexed) {
    return "尚未完成索引"
  }

  return new Date(lastIndexed * 1000).toLocaleString("zh-CN")
}

function formatSearchError(error: unknown) {
  const appError = toAppError(error)
  return appError.hint
    ? `${appError.title}：${appError.detail}（${appError.hint}）`
    : `${appError.title}：${appError.detail}`
}

interface SearchViewContextValue {
  currentCase: Case | null
  searchQuery: string
  setSearchQuery: (query: string) => void
  selectedDirectory: string
  setSelectedDirectory: (directory: string) => void
  directoryTree: SearchDirectoryNode[]
  submittedSearch: SearchSubmission | null
  conditionsChanged: boolean
  indexStatus: FtsIndexStatus | null
  results: FtsSearchResult | null
  searchError: string | null
  searching: boolean
  loadingStatus: boolean
  isIndexing: boolean
  drawerFilePath: string | null
  setDrawerFilePath: (filePath: string | null) => void
  handleSearch: () => Promise<void>
  handleRebuildIndex: () => Promise<void>
}

const SearchViewContext = createContext<SearchViewContextValue | null>(null)

export function SearchViewProvider({ children }: { children: ReactNode }) {
  const searchActive = useAppStore((state) => state.workspacePanes.some(
    (pane) => pane.activeTabId === "view:search",
  ))
  const currentCase = useAppStore((state) => state.currentCase)
  const fileTree = useAppStore((state) => state.fileTree)
  const searchQuery = useAppStore((state) => state.searchQuery)
  const setSearchQuery = useAppStore((state) => state.setSearchQuery)
  const dataVersion = useAppStore((state) => state.dataVersion)
  const tasks = useBackgroundTaskStore((state) => state.tasks)
  const { startIndexing } = useIndexCase()
  const [selectedDirectory, setSelectedDirectory] = useState("")
  const [submittedSearch, setSubmittedSearch] = useState<SearchSubmission | null>(null)
  const [indexStatus, setIndexStatus] = useState<FtsIndexStatus | null>(null)
  const [results, setResults] = useState<FtsSearchResult | null>(null)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const [loadingStatus, setLoadingStatus] = useState(false)
  const [drawerFilePath, setDrawerFilePath] = useState<string | null>(null)
  const searchRequestRef = useRef(0)
  const statusRequestRef = useRef(0)
  const currentCasePathRef = useRef(currentCase?.path ?? "")
  currentCasePathRef.current = currentCase?.path ?? ""

  const directoryTree = useMemo(
    () => buildSearchDirectoryTree(currentCase?.path ?? "", fileTree),
    [currentCase?.path, fileTree],
  )

  const conditionsChanged = useMemo(
    () => currentCase
      ? haveSearchConditionsChanged(
          submittedSearch,
          currentCase.path,
          searchQuery,
          selectedDirectory || currentCase.path,
        )
      : false,
    [currentCase, searchQuery, selectedDirectory, submittedSearch],
  )

  const isIndexing = tasks.some(
    (task) =>
      task.taskType === "index"
      && task.sourceFilePath === currentCase?.path
      && task.status === "running",
  )

  const loadIndexStatus = useCallback(async (casePath: string) => {
    const requestId = ++statusRequestRef.current
    if (currentCasePathRef.current === casePath) {
      setLoadingStatus(true)
    }

    try {
      const status = await ftsGetIndexStatus(casePath)
      if (
        requestId === statusRequestRef.current
        && currentCasePathRef.current === casePath
      ) {
        setIndexStatus(status)
      }
      return status
    } catch (error) {
      if (
        requestId === statusRequestRef.current
        && currentCasePathRef.current === casePath
      ) {
        setIndexStatus(null)
        showErrorToast(error, { operation: "读取索引状态" })
      }
      return null
    } finally {
      if (
        requestId === statusRequestRef.current
        && currentCasePathRef.current === casePath
      ) {
        setLoadingStatus(false)
      }
    }
  }, [])

  useEffect(() => {
    const nextCasePath = currentCase?.path ?? ""
    searchRequestRef.current += 1
    statusRequestRef.current += 1
    setSearchQuery("")
    setSelectedDirectory(nextCasePath)
    setSubmittedSearch(null)
    setIndexStatus(null)
    setResults(null)
    setSearchError(null)
    setSearching(false)
    setLoadingStatus(false)
    setDrawerFilePath(null)
  }, [currentCase?.path, setSearchQuery])

  useEffect(() => {
    if (!currentCase || !searchActive) {
      return
    }

    void loadIndexStatus(currentCase.path)
  }, [currentCase, dataVersion, loadIndexStatus, searchActive])

  useEffect(() => {
    if (!searchActive) {
      setDrawerFilePath(null)
    }
  }, [searchActive])

  useEffect(() => {
    if (!currentCase || !selectedDirectory || fileTree.length === 0) {
      return
    }

    const normalizeDirectory = (path: string) => normalizePath(path).replace(/\/+$/, "")
    const validDirectories = new Set([
      normalizeDirectory(currentCase.path),
      ...collectSearchDirectoryPaths(directoryTree).map(normalizeDirectory),
    ])
    if (!validDirectories.has(normalizeDirectory(selectedDirectory))) {
      setSelectedDirectory(currentCase.path)
    }
  }, [currentCase, directoryTree, fileTree.length, selectedDirectory])

  async function handleSearch() {
    if (!currentCase) {
      showToast("请先打开案件", "error")
      return
    }

    const casePath = currentCase.path
    const submission = createSearchSubmission(
      casePath,
      searchQuery,
      selectedDirectory || casePath,
    )
    const requestId = ++searchRequestRef.current

    setSubmittedSearch(submission)
    setDrawerFilePath(null)
    setResults(null)
    setSearchError(null)

    if (!submission.query) {
      setSearching(false)
      setResults({ matches: [], total: 0, truncated: false })
      return
    }

    setSearching(true)
    try {
      const effectiveStatus = await loadIndexStatus(casePath)
      if (!isLatestSearchRequest(
        requestId,
        searchRequestRef.current,
        casePath,
        currentCasePathRef.current,
      )) {
        return
      }

      if (!effectiveStatus || effectiveStatus.total_files === 0) {
        await startIndexing(casePath)
        if (!isLatestSearchRequest(
          requestId,
          searchRequestRef.current,
          casePath,
          currentCasePathRef.current,
        )) {
          return
        }
        await loadIndexStatus(casePath)
      }

      const nextResults = await ftsSearch(
        casePath,
        submission.query,
        submission.relativeFilter || undefined,
      )
      if (isLatestSearchRequest(
        requestId,
        searchRequestRef.current,
        casePath,
        currentCasePathRef.current,
      )) {
        setResults(nextResults)
      }
    } catch (error) {
      if (isLatestSearchRequest(
        requestId,
        searchRequestRef.current,
        casePath,
        currentCasePathRef.current,
      )) {
        setSearchError(formatSearchError(error))
        showErrorToast(error, { operation: "搜索" })
      }
    } finally {
      if (isLatestSearchRequest(
        requestId,
        searchRequestRef.current,
        casePath,
        currentCasePathRef.current,
      )) {
        setSearching(false)
      }
    }
  }

  async function handleRebuildIndex() {
    if (!currentCase) {
      return
    }

    const casePath = currentCase.path
    try {
      await startIndexing(casePath)
      if (currentCasePathRef.current !== casePath) {
        return
      }
      await loadIndexStatus(casePath)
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
        selectedDirectory: selectedDirectory || currentCase?.path || "",
        setSelectedDirectory,
        directoryTree,
        submittedSearch,
        conditionsChanged,
        indexStatus,
        results,
        searchError,
        searching,
        loadingStatus,
        isIndexing,
        drawerFilePath,
        setDrawerFilePath,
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
