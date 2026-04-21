import { Edit3, History, FileDown, Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { markdownToHtml } from "@/lib/draft-markdown-bridge"
import { exportToDocx } from "@/lib/draft-export-docx"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { getFileName } from "@/lib/path-utils"
import { showToast } from "@/stores/toast-store"

interface DraftToolbarProps {
  getMarkdown: () => string
  filePath: string
  isEditing: boolean
  markdownEditMode: "rich" | "source"
  showVersions?: boolean
  onMarkdownModeChange: (nextMode: "rich" | "source") => void
  onToggleEditing: () => void
  onToggleVersions?: () => void
}

export function DraftToolbar({
  getMarkdown,
  filePath,
  isEditing,
  markdownEditMode,
  showVersions,
  onMarkdownModeChange,
  onToggleEditing,
  onToggleVersions,
}: DraftToolbarProps) {
  async function handleExportDocx() {
    try {
      const html = await markdownToHtml(getMarkdown())
      const stem = getFileName(filePath).replace(/\.[^.]+$/, "")
      await exportToDocx(html, filePath, stem)
      showToast(`已导出 DOCX：${stem}.docx`, "success")
    } catch (err) {
      showToast(`导出失败：${err instanceof Error ? err.message : String(err)}`, "error")
    }
  }

  return (
    <div className="flex items-center gap-1.5 border-b px-3 py-1.5 print:hidden">
      <div className="flex-1" />

      {isEditing ? (
        <div className="flex items-center rounded-lg border bg-muted/40 p-0.5">
          <Button
            type="button"
            variant={markdownEditMode === "rich" ? "default" : "ghost"}
            size="sm"
            onClick={() => onMarkdownModeChange("rich")}
          >
            富编辑
          </Button>
          <Button
            type="button"
            variant={markdownEditMode === "source" ? "default" : "ghost"}
            size="sm"
            onClick={() => onMarkdownModeChange("source")}
          >
            Markdown 源码
          </Button>
        </div>
      ) : null}

      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                role="switch"
                aria-checked={isEditing}
                onClick={onToggleEditing}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  isEditing ? "bg-primary" : "bg-muted"
                }`}
                aria-label="切换草稿编辑模式"
              />
            }
          >
            <span
              className={`inline-flex h-5 w-5 items-center justify-center rounded-full bg-background text-muted-foreground shadow-sm transition-transform ${
                isEditing ? "translate-x-5" : "translate-x-0.5"
              }`}
            >
              <Edit3 className="h-3 w-3" />
            </span>
          </TooltipTrigger>
          <TooltipContent>{isEditing ? "关闭编辑" : "开启编辑"}</TooltipContent>
        </Tooltip>
      </TooltipProvider>

      <Button
        variant="outline"
        size="sm"
        className="h-7 gap-1.5 px-2.5 text-xs"
        onClick={() => void handleExportDocx()}
      >
        <FileDown className="h-3.5 w-3.5" />导出 DOCX
      </Button>

      <Button
        variant="outline"
        size="sm"
        className="h-7 gap-1.5 px-2.5 text-xs"
        onClick={() => window.print()}
      >
        <Printer className="h-3.5 w-3.5" />打印 / PDF
      </Button>

      {onToggleVersions && (
        <Button
          variant={showVersions ? "secondary" : "outline"}
          size="sm"
          className="h-7 gap-1.5 px-2.5 text-xs"
          onClick={onToggleVersions}
        >
          <History className="h-3.5 w-3.5" />版本历史
        </Button>
      )}
    </div>
  )
}
