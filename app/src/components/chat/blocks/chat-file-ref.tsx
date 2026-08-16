import { Button } from "@/components/ui/button"
import { FileTypeIcon } from "@/components/ui/file-type-icon"
import { getFileName } from "@/lib/path-utils"
import { cn } from "@/lib/utils"

interface ChatFileRefProps {
  /** Case-relative path. Shown as its file name; the full path is the tooltip. */
  path: string
  onOpen?: (path: string) => void
  /** Show the whole path instead of just the file name. */
  showFullPath?: boolean
  /** Keep the path tooltip by default; disable it when a separate action owns opening. */
  showTooltip?: boolean
  className?: string
}

/**
 * One way to name a file in the chat stream, replacing the mono path strip,
 * the bordered chip and the bare text link that had grown up separately.
 */
export function ChatFileRef({
  path,
  onOpen,
  showFullPath = false,
  showTooltip = true,
  className,
}: ChatFileRefProps) {
  const label = showFullPath ? path : getFileName(path)
  const shell = cn(
    "inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-card px-2 py-1 text-xs",
    className,
  )
  const body = (
    <>
      <FileTypeIcon filePath={path} className="size-3.5" />
      <span className="truncate">{label}</span>
    </>
  )

  if (!onOpen) {
    return (
      <span
        className={cn(shell, "text-muted-foreground")}
        title={showTooltip ? path : undefined}
      >
        {body}
      </span>
    )
  }

  return (
    <Button
      unstyled
      type="button"
      variant="ghost"
      onClick={() => onOpen(path)}
      tooltip={showTooltip ? `打开 ${path}` : undefined}
      className={cn(
        shell,
        "text-foreground transition-colors hover:bg-surface-hover",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      )}
    >
      {body}
    </Button>
  )
}
