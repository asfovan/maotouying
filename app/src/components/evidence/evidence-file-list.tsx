import { useEffect, useState } from "react"
import { File, FileText, Image, Loader2, RefreshCw } from "lucide-react"
import { listDirectory } from "@/commands/fs"
import { getFileCategory } from "@/lib/file-types"
import { joinPath } from "@/lib/path-utils"
import { cn } from "@/lib/utils"
import type { FileNode } from "@/types/case"

interface EvidenceFileListProps {
  casePath: string
  selectedFile: string | null
  onFileSelect: (path: string) => void
  className?: string
}

function FileIcon({ filePath }: { filePath: string }) {
  const category = getFileCategory(filePath)
  if (category === "image") return <Image className="h-3.5 w-3.5 shrink-0 text-green-500" />
  if (category === "pdf") return <FileText className="h-3.5 w-3.5 shrink-0 text-red-500" />
  if (category === "document") return <FileText className="h-3.5 w-3.5 shrink-0 text-blue-500" />
  return <File className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
}

export function EvidenceFileList({
  casePath,
  selectedFile,
  onFileSelect,
  className,
}: EvidenceFileListProps) {
  const [files, setFiles] = useState<FileNode[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  async function loadFiles() {
    setLoading(true)
    setLoadError(null)
    try {
      const entries = await listDirectory(joinPath(casePath, "evidence"))
      setFiles(
        entries
          .filter((entry) => !entry.is_dir && !entry.name.startsWith("."))
          .sort((a, b) => a.name.localeCompare(b.name, "zh-CN")),
      )
    } catch {
      setFiles([])
      setLoadError("无法读取目录")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadFiles()
  }, [casePath])

  return (
    <div className={cn("flex h-full min-h-0 flex-col bg-muted/20", className)}>
      <div className="flex items-center justify-between border-b px-3 py-2">
        <span className="text-xs font-medium text-muted-foreground">证据文件</span>
        <button
          type="button"
          onClick={() => void loadFiles()}
          disabled={loading}
          className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
          title="刷新"
        >
          <RefreshCw className={cn("h-3 w-3", loading && "animate-spin")} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {loading && files.length === 0 ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          </div>
        ) : loadError ? (
          <p className="px-3 py-4 text-center text-xs text-muted-foreground">{loadError}</p>
        ) : files.length === 0 ? (
          <p className="px-3 py-4 text-center text-xs text-muted-foreground">暂无文件</p>
        ) : (
          files.map((file) => (
            <button
              key={file.path}
              type="button"
              onClick={() => onFileSelect(file.path)}
              title={file.name}
              className={cn(
                "flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors",
                selectedFile === file.path
                  ? "bg-primary/10 text-primary"
                  : "text-foreground hover:bg-accent",
              )}
            >
              <FileIcon filePath={file.path} />
              <span className="truncate">{file.name}</span>
            </button>
          ))
        )}
      </div>
    </div>
  )
}
