import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

export interface WorkspaceFilePreviewHeaderProps {
  fileName: string
  filePath?: string
  hideFileName?: boolean
  surfaceClassName?: string
  controlsClassName?: string
  controls?: ReactNode
  action?: ReactNode
  status?: ReactNode
  statusVariant?: "default" | "warning" | "error"
}

export function WorkspaceFilePreviewHeader({
  fileName,
  hideFileName = false,
  surfaceClassName,
  controlsClassName,
  controls,
  action,
  status,
  statusVariant = "default",
}: WorkspaceFilePreviewHeaderProps) {
  return (
    <>
      <div className={cn(
        "relative z-10 flex min-h-10 shrink-0 items-center border-b bg-background py-1.5 pr-3 pl-5",
        surfaceClassName,
      )}>
        {!hideFileName ? (
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {fileName}
          </span>
        ) : null}
        {controls ? (
          <div className={cn("mx-1 flex items-center", controlsClassName ?? "shrink-0")}>
            {controls}
          </div>
        ) : null}
        {action}
      </div>
      {status ? (
        <div
          className={cn(
            "relative z-10 shrink-0 border-b bg-background py-1.5 pr-3 pl-5 text-xs",
            surfaceClassName,
            statusVariant === "error"
              ? "text-destructive"
              : statusVariant === "warning"
                ? "text-amber-700 dark:text-amber-400"
                : "text-muted-foreground",
          )}
        >
          {status}
        </div>
      ) : null}
    </>
  )
}
