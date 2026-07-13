import { useEffect } from "react"
import { X } from "lucide-react"
import { useAppStore } from "@/stores/app-store"
import { readFile } from "@/commands/fs"
import { getFileCategory, isBinary } from "@/lib/file-types"
import { FilePreview } from "@/components/editor/file-preview"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import { getFileName } from "@/lib/path-utils"
import { toAppError } from "@/lib/app-error"

export function PreviewPanel() {
  const selectedFile = useAppStore((s) => s.selectedFile)
  const fileContent = useAppStore((s) => s.fileContent)
  const setFileContent = useAppStore((s) => s.setFileContent)
  const setSelectedFile = useAppStore((s) => s.setSelectedFile)

  useEffect(() => {
    let cancelled = false

    if (!selectedFile) {
      setFileContent("")
      return () => {
        cancelled = true
      }
    }

    const category = getFileCategory(selectedFile)

    if (isBinary(category)) {
      setFileContent("")
      return () => {
        cancelled = true
      }
    }

    readFile(selectedFile)
      .then((content) => {
        if (!cancelled && useAppStore.getState().selectedFile === selectedFile) {
          setFileContent(content)
        }
      })
      .catch((err) => {
        if (cancelled || useAppStore.getState().selectedFile !== selectedFile) {
          return
        }
        const appError = toAppError(err)
        const hintLine = appError.hint ? `\n${appError.hint}` : ""
        setFileContent(`${appError.title}\n${appError.detail}${hintLine}`)
      })

    return () => {
      cancelled = true
    }
  }, [selectedFile, setFileContent])

  if (!selectedFile) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        选择文件以预览
      </div>
    )
  }

  const fileName = getFileName(selectedFile)

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b px-3 py-1.5">
        <TruncatedTextTooltip
          text={fileName}
          tooltipText={selectedFile}
          className="flex-1 text-xs text-muted-foreground"
          tooltipClassName="max-w-md"
          align="start"
        />
        <button
          onClick={() => setSelectedFile(null)}
          className="shrink-0 rounded p-1 text-muted-foreground hover:bg-accent"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="flex-1 min-w-0 overflow-auto">
        <FilePreview
          key={selectedFile}
          filePath={selectedFile}
          textContent={fileContent}
        />
      </div>
    </div>
  )
}
