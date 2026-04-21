import { useState } from "react"
import { Edit3, History, FileDown, Printer, Save } from "lucide-react"
import { Button } from "@/components/ui/button"
import { markdownToHtml } from "@/lib/draft-markdown-bridge"
import { exportToDocx } from "@/lib/draft-export-docx"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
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
  onSaveVersion: (label: string) => Promise<void>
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
  onSaveVersion,
  onToggleVersions,
}: DraftToolbarProps) {
  const [saveDialogOpen, setSaveDialogOpen] = useState(false)
  const [versionLabel, setVersionLabel] = useState("")
  const [savingVersion, setSavingVersion] = useState(false)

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

  async function handleSaveVersion() {
    const nextLabel = versionLabel.trim()
    if (!nextLabel) return

    setSavingVersion(true)
    try {
      await onSaveVersion(nextLabel)
      setVersionLabel("")
      setSaveDialogOpen(false)
    } catch {
      // The editor layer already reports save failures via toast.
    } finally {
      setSavingVersion(false)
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

      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="outline"
                size="icon-sm"
                className="h-7 w-7"
                aria-label="保存为版本"
                onClick={() => setSaveDialogOpen(true)}
              />
            }
          >
            <Save className="h-3.5 w-3.5" />
          </TooltipTrigger>
          <TooltipContent>保存为版本</TooltipContent>
        </Tooltip>
      </TooltipProvider>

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

      <Dialog
        open={saveDialogOpen}
        onOpenChange={(open) => {
          setSaveDialogOpen(open)
          if (!open) {
            setVersionLabel("")
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>保存为版本</DialogTitle>
            <DialogDescription>输入版本名称后，将当前草稿内容存入版本历史。</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="draft-version-label">版本名称</Label>
            <Input
              id="draft-version-label"
              placeholder="例如：第三稿"
              value={versionLabel}
              onChange={(event) => setVersionLabel(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault()
                  void handleSaveVersion()
                }
              }}
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              onClick={() => void handleSaveVersion()}
              disabled={!versionLabel.trim() || savingVersion}
            >
              <Save className="h-3.5 w-3.5" />
              {savingVersion ? "保存中..." : "存为版本"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
