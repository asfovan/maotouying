import { useState } from "react"
import { BookmarkPlus, FileDown, History, Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { listDirectory } from "@/commands/fs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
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
import { markdownToHtml } from "@/lib/draft-markdown-bridge"
import { exportToDocx } from "@/lib/draft-export-docx"
import { getFileName, relativePath } from "@/lib/path-utils"
import { printDocumentContent } from "@/lib/print-document"
import { useAppStore } from "@/stores/app-store"
import { showToast } from "@/stores/toast-store"

interface MarkdownDocumentActionsProps {
  getMarkdown: () => string
  filePath: string
  showVersions?: boolean
  onSaveVersion: (label: string) => Promise<void>
  onToggleVersions?: () => void
}

export function MarkdownDocumentActions({
  getMarkdown,
  filePath,
  showVersions,
  onSaveVersion,
  onToggleVersions,
}: MarkdownDocumentActionsProps) {
  const [saveDialogOpen, setSaveDialogOpen] = useState(false)
  const [versionLabel, setVersionLabel] = useState("")
  const [savingVersion, setSavingVersion] = useState(false)
  const currentCase = useAppStore((state) => state.currentCase)
  const setFileTree = useAppStore((state) => state.setFileTree)

  async function handleExportDocx() {
    try {
      const html = await markdownToHtml(getMarkdown())
      const stem = getFileName(filePath).replace(/\.[^.]+$/, "")
      const outputPath = await exportToDocx(html, filePath, stem)
      if (currentCase) {
        listDirectory(currentCase.path).then(setFileTree).catch(() => {})
      }
      const displayPath = currentCase
        ? relativePath(currentCase.path, outputPath) ?? outputPath
        : outputPath
      showToast(`已导出 DOCX：${displayPath}`, "success")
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

  async function handlePrint() {
    try {
      await printDocumentContent(filePath, getMarkdown())
    } catch (err) {
      showToast(`打印失败：${err instanceof Error ? err.message : String(err)}`, "error")
    }
  }

  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="outline"
              size="icon-sm"
              className="h-7 w-7"
              aria-label="导出 DOCX"
              onClick={() => void handleExportDocx()}
            />
          }
        >
          <FileDown className="h-3.5 w-3.5" />
        </TooltipTrigger>
        <TooltipContent>导出 DOCX</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="outline"
              size="icon-sm"
              className="h-7 w-7"
              aria-label="打印 / PDF"
              onClick={() => void handlePrint()}
            />
          }
        >
          <Printer className="h-3.5 w-3.5" />
        </TooltipTrigger>
        <TooltipContent>打印 / PDF</TooltipContent>
      </Tooltip>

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
          <BookmarkPlus className="h-3.5 w-3.5" />
        </TooltipTrigger>
        <TooltipContent>保存为版本</TooltipContent>
      </Tooltip>

      {onToggleVersions ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant={showVersions ? "secondary" : "outline"}
                size="icon-sm"
                className="h-7 w-7"
                aria-label="版本历史"
                onClick={onToggleVersions}
              />
            }
          >
            <History className="h-3.5 w-3.5" />
          </TooltipTrigger>
          <TooltipContent>版本历史</TooltipContent>
        </Tooltip>
      ) : null}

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
            <DialogDescription>输入版本名称后，将当前文档内容存入版本历史。</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="document-version-label">版本名称</Label>
            <Input
              id="document-version-label"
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
              <BookmarkPlus className="h-3.5 w-3.5" />
              {savingVersion ? "保存中..." : "存为版本"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
