import { Button } from "@/components/ui/button"
import { FileTypeIcon } from "@/components/ui/file-type-icon"
import { getFileName } from "@/lib/path-utils"
import { cn } from "@/lib/utils"

interface ChatFileRefProps {
  /** Case-relative path. Shown as its file name unless showFullPath is set. */
  path: string
  onOpen?: (path: string) => void
  /** Show the whole path instead of just the file name. */
  showFullPath?: boolean
  /** 目录引用：换文件夹图标，且天然不可点击（openFileTab 只处理文件）。 */
  isDirectory?: boolean
  /** 覆盖展示文本，例如 @提及需要带上 @ 前缀。 */
  label?: string
  className?: string
}

/**
 * One way to name a file in the chat stream, replacing the mono path strip,
 * the bordered chip and the bare text link that had grown up separately.
 *
 * 虚线边框是「这是一个文档」的统一视觉语义，和实线的卡片、事件行等容器区分开。
 * 芯片一律不带 tooltip：路径要么已经完整显示，要么就只给文件名。
 *
 * 字号和字重都用 ! 锁死，不继承上下文：正文里模型可能把路径写在 ** ** 里落进
 * font-semibold 的 strong，卡片里也有 font-medium 的容器，折叠区还会强制 11px。
 */
export function ChatFileRef({
  path,
  onOpen,
  showFullPath = false,
  isDirectory = false,
  label: labelOverride,
  className,
}: ChatFileRefProps) {
  const label = labelOverride ?? (showFullPath ? path : getFileName(path))
  const shell = cn(
    "inline-flex max-w-full items-center gap-1.5 rounded-md border border-dashed border-border bg-card px-2 py-1 !text-xs !font-normal",
    className,
  )
  const body = (
    <>
      <FileTypeIcon filePath={path} isDirectory={isDirectory} className="size-3.5" />
      <span className="truncate">{label}</span>
    </>
  )

  // 不可点击时不给 hover 背景，也不给手势：看起来能点却点不动是更糟的失败方式。
  if (!onOpen) {
    return <span className={cn(shell, "text-muted-foreground")}>{body}</span>
  }

  // 手势由 index.css 的 button:not(:disabled){cursor:pointer} 提供，无需额外类名。
  return (
    <Button
      unstyled
      type="button"
      variant="ghost"
      onClick={() => onOpen(path)}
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
