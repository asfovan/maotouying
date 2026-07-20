import { RefreshCw, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  SEARCH_FOLDER_FILTER_OPTIONS,
  formatSearchIndexedAt,
  formatSearchIndexStatus,
  useSearchView,
} from "./search-view-context"

export function SearchTopBar() {
  const {
    currentCase,
    searchQuery,
    setSearchQuery,
    folderFilter,
    setFolderFilter,
    indexStatus,
    searching,
    loadingStatus,
    isIndexing,
    handleSearch,
    handleRebuildIndex,
  } = useSearchView()

  const searchDisabled = !currentCase
  const rebuildDisabled = !currentCase || isIndexing || loadingStatus

  return (
    <div className="sticky top-0 z-10 border-b bg-background/95 px-4 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      <div className="space-y-3">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          全文搜索
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <Input
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault()
                void handleSearch()
              }
            }}
            placeholder={searchDisabled ? "请先打开案件" : "搜索案件内容"}
            disabled={searchDisabled}
            className="w-[280px] shrink-0"
          />
          <Select
            value={folderFilter}
            onValueChange={(value) => {
              if (value !== null) setFolderFilter(value)
            }}
            disabled={searchDisabled}
          >
            <SelectTrigger className="w-[132px] shrink-0 bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SEARCH_FOLDER_FILTER_OPTIONS.map((option) => (
                <SelectItem key={option.value || "all"} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            onClick={() => void handleSearch()}
            disabled={searchDisabled || searching}
            className="shrink-0"
          >
            <Search className="h-4 w-4" />
            {searching ? "搜索中..." : "搜索"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleRebuildIndex()}
            disabled={rebuildDisabled}
            className="shrink-0"
          >
            <RefreshCw className={`h-4 w-4 ${isIndexing || loadingStatus ? "animate-spin" : ""}`} />
            {isIndexing ? "索引中..." : "重建索引"}
          </Button>
        </div>

        <div className="text-xs text-muted-foreground">
          <div className="space-y-1">
            <div>
              {searchDisabled
                ? "请先打开案件后再执行全文搜索"
                : formatSearchIndexStatus(indexStatus)}
            </div>
            <div>
              {searchDisabled
                ? "搜索结果会显示在左侧栏，点击结果后在这里预览或编辑文件。"
                : formatSearchIndexedAt(indexStatus?.last_indexed ?? null)}
            </div>
            {!searchDisabled && (indexStatus?.needs_ocr ?? 0) > 0 ? (
              <div className="max-w-3xl leading-relaxed">
                这里只统计搜索索引仍缺少文本的扫描 PDF / 图片，不等同于“OCR 文档预处理”面板的待整理数量。
                补齐 OCR 缓存后，搜索状态会自动刷新；如需手动处理，可先选中文件，再点击文件预览顶部的「提取正文」图标。
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}
