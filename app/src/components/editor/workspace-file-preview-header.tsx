import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

export interface WorkspaceFilePreviewHeaderProps {
  fileName: string
  filePath?: string
  controls?: ReactNode
  action?: ReactNode
  status?: ReactNode
  statusVariant?: "default" | "error"
}

export function WorkspaceFilePreviewHeader({
  fileName,
  controls,
  action,
  status,
  statusVariant = "default",
}: WorkspaceFilePreviewHeaderProps) {
  return (
    <>
      <div className="relative z-10 flex min-h-10 shrink-0 items-center border-b bg-background py-1.5 pr-3 pl-5">
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {fileName}
        </span>
        {controls ? (
          <div className="mx-1 flex shrink-0 items-center">
            {controls}
          </div>
        ) : null}
        {action}
      </div>
      {status ? (
        <div
          className={cn(
            "relative z-10 shrink-0 border-b bg-background py-1.5 pr-3 pl-5 text-xs",
            statusVariant === "error" ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {status}
        </div>
      ) : null}
    </>
  )
}
