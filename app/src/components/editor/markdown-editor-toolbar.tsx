import type { ReactNode } from "react"
import { Edit3, Save } from "lucide-react"
import { WorkspaceFilePreviewHeader } from "@/components/editor/workspace-file-preview-header"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"

export type MarkdownEditMode = "rich" | "source"

interface MarkdownEditorToolbarProps {
  fileName: string
  statusText: string
  isEditing: boolean
  markdownEditMode: MarkdownEditMode
  showMarkdownModeToggle?: boolean
  editToggleAriaLabel?: string
  closedEditingLabel?: string
  openedEditingLabel?: string
  saveTooltip?: string
  saveDisabled?: boolean
  extraActions?: ReactNode
  onMarkdownModeChange: (nextMode: MarkdownEditMode) => void
  onToggleEditing: () => void
  onSave: () => void | Promise<void>
}

export function MarkdownEditorToolbar({
  fileName,
  statusText,
  isEditing,
  markdownEditMode,
  showMarkdownModeToggle = true,
  editToggleAriaLabel = "切换编辑模式",
  closedEditingLabel = "开启编辑",
  openedEditingLabel = "关闭编辑",
  saveTooltip = "保存",
  saveDisabled = false,
  extraActions,
  onMarkdownModeChange,
  onToggleEditing,
  onSave,
}: MarkdownEditorToolbarProps) {
  return (
    <WorkspaceFilePreviewHeader
      fileName={fileName}
      controls={(
        <TooltipProvider>
          <div
            role="toolbar"
            aria-label={`${fileName} 编辑操作`}
            className="flex items-center gap-1.5 whitespace-nowrap"
          >
            <span aria-live="polite" className="shrink-0 text-xs text-muted-foreground">
              {statusText}
            </span>

            {isEditing && showMarkdownModeToggle ? (
              <div className="flex shrink-0 items-center rounded-lg border bg-muted/40 p-0.5">
                <Button
                  type="button"
                  variant={markdownEditMode === "rich" ? "default" : "ghost"}
                  size="xs"
                  onClick={() => onMarkdownModeChange("rich")}
                >
                  富编辑
                </Button>
                <Button
                  type="button"
                  variant={markdownEditMode === "source" ? "default" : "ghost"}
                  size="xs"
                  onClick={() => onMarkdownModeChange("source")}
                >
                  Markdown 源码
                </Button>
              </div>
            ) : null}

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    type="button"
                    role="switch"
                    aria-checked={isEditing}
                    onClick={onToggleEditing}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center justify-start rounded-full px-0 transition-colors ${
                      isEditing ? "bg-primary hover:bg-primary" : "bg-muted hover:bg-muted"
                    }`}
                    aria-label={editToggleAriaLabel}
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
              <TooltipContent>{isEditing ? openedEditingLabel : closedEditingLabel}</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    onClick={() => void onSave()}
                    disabled={saveDisabled}
                  />
                }
              >
                <Save className="h-4 w-4" />
              </TooltipTrigger>
              <TooltipContent>{saveTooltip}</TooltipContent>
            </Tooltip>

            {extraActions ? <div className="flex shrink-0 items-center gap-1.5">{extraActions}</div> : null}
          </div>
        </TooltipProvider>
      )}
    />
  )
}
