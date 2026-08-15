import type { ReactNode } from "react"
import { Code2, Edit3, Eye, FilePenLine, Save } from "lucide-react"
import { WorkspaceFilePreviewHeader } from "@/components/editor/workspace-file-preview-header"
import { Button } from "@/components/ui/button"
import { Switch, SwitchThumb } from "@/components/ui/switch"
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

export type MarkdownEditMode = "rich" | "source"
export type MarkdownViewMode = MarkdownEditMode | "preview"

interface MarkdownEditorToolbarProps {
  fileName: string
  statusText: string
  statusVariant?: "default" | "unsaved" | "saved"
  isEditing: boolean
  markdownEditMode: MarkdownEditMode
  showMarkdownModeToggle?: boolean
  allowEditing?: boolean
  editToggleAriaLabel?: string
  closedEditingLabel?: string
  openedEditingLabel?: string
  saveTooltip?: string
  saveDisabled?: boolean
  extraActions?: ReactNode
  onViewModeChange: (nextMode: MarkdownViewMode) => void
  onSave: () => void | Promise<void>
}

export function MarkdownEditorToolbar({
  fileName,
  statusText,
  statusVariant = "default",
  isEditing,
  markdownEditMode,
  showMarkdownModeToggle = true,
  allowEditing = true,
  editToggleAriaLabel = "切换编辑模式",
  closedEditingLabel = "开启编辑",
  openedEditingLabel = "关闭编辑",
  saveTooltip = "保存",
  saveDisabled = false,
  extraActions,
  onViewModeChange,
  onSave,
}: MarkdownEditorToolbarProps) {
  const activeViewMode: MarkdownViewMode = isEditing ? markdownEditMode : "preview"

  return (
    <WorkspaceFilePreviewHeader
      fileName={fileName}
      hideFileName={showMarkdownModeToggle}
      surfaceClassName="bg-[#FAF9F5]"
      controlsClassName={showMarkdownModeToggle ? "min-w-0 flex-1" : undefined}
      controls={(
        <TooltipProvider>
          <div
            role="toolbar"
            aria-label={`${fileName} 编辑操作`}
            className={cn(
              "flex items-center gap-1.5 whitespace-nowrap",
              showMarkdownModeToggle && "min-w-0 flex-1",
            )}
          >
            {showMarkdownModeToggle && allowEditing ? (
              <Tabs
                value={activeViewMode}
                onValueChange={(value) => {
                  if (value === "rich" || value === "source" || value === "preview") {
                    onViewModeChange(value)
                  }
                }}
                className="-ml-[5px] min-w-0 gap-0"
              >
                <TabsList className="relative h-8 shrink-0 gap-1.5 rounded-full bg-[#EEEEEA] px-1 py-0.5">
                  <TabsIndicator className="rounded-full bg-white shadow-none" />
                  <Tooltip>
                    <TooltipTrigger
                      render={(
                        <TabsTrigger
                          value="rich"
                          className="z-10 h-6 w-10 flex-none rounded-full px-0 data-active:bg-transparent data-active:shadow-none dark:data-active:bg-transparent"
                          aria-label="富文本编辑"
                        />
                      )}
                    >
                      <FilePenLine className="size-3.5" aria-hidden="true" />
                    </TooltipTrigger>
                    <TooltipContent side="bottom">富文本编辑</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger
                      render={(
                        <TabsTrigger
                          value="source"
                          className="z-10 h-6 w-10 flex-none rounded-full px-0 data-active:bg-transparent data-active:shadow-none dark:data-active:bg-transparent"
                          aria-label="源码编辑"
                        />
                      )}
                    >
                      <Code2 className="size-3.5" aria-hidden="true" />
                    </TooltipTrigger>
                    <TooltipContent side="bottom">源码编辑</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger
                      render={(
                        <TabsTrigger
                          value="preview"
                          className="z-10 h-6 w-10 flex-none rounded-full px-0 data-active:bg-transparent data-active:shadow-none dark:data-active:bg-transparent"
                          aria-label="预览"
                        />
                      )}
                    >
                      <Eye className="size-3.5" aria-hidden="true" />
                    </TooltipTrigger>
                    <TooltipContent side="bottom">预览</TooltipContent>
                  </Tooltip>
                </TabsList>
              </Tabs>
            ) : null}

            <div className={cn(
              "flex shrink-0 items-center gap-1.5 text-[#85857F] [&_[data-slot=button]]:text-[#85857F] [&_[data-slot=button]:hover]:text-[#686862]",
              showMarkdownModeToggle && "ml-auto",
            )}>
              <span
                aria-live="polite"
                className={cn(
                  "shrink-0 text-xs",
                  statusVariant === "unsaved"
                    ? "text-destructive"
                    : statusVariant === "saved"
                      ? "text-[#4F6F5E]"
                      : "text-[#85857F]",
                )}
              >
                {statusText}
              </span>

              {!showMarkdownModeToggle && allowEditing ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Switch
                        checked={isEditing}
                        onCheckedChange={() => onViewModeChange(isEditing ? "preview" : "source")}
                        className="h-6 w-11"
                        aria-label={editToggleAriaLabel}
                      >
                        <SwitchThumb className="size-5 data-checked:translate-x-5">
                          <Edit3 className="size-3" />
                        </SwitchThumb>
                      </Switch>
                    }
                  />
                  <TooltipContent>{isEditing ? openedEditingLabel : closedEditingLabel}</TooltipContent>
                </Tooltip>
              ) : null}

              {allowEditing ? (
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
              ) : null}

              {extraActions ? <div className="flex shrink-0 items-center gap-1.5">{extraActions}</div> : null}
            </div>
          </div>
        </TooltipProvider>
      )}
    />
  )
}
