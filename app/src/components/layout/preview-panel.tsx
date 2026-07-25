import { useEffect } from "react"
import { useAppStore } from "@/stores/app-store"
import { readFile } from "@/commands/fs"
import { getFileCategory, isBinary } from "@/lib/file-types"
import { FilePreview } from "@/components/editor/file-preview"
import { toAppError } from "@/lib/app-error"

export function PreviewPanel({ filePath }: { filePath: string }) {
  const fileContent = useAppStore((s) => s.fileContent)
  const setFileContent = useAppStore((s) => s.setFileContent)
  const activeWorkspaceTabId = useAppStore((s) => s.activeWorkspaceTabId)
  const closeWorkspaceTab = useAppStore((s) => s.closeWorkspaceTab)

  useEffect(() => {
    let cancelled = false

    const category = getFileCategory(filePath)

    if (isBinary(category)) {
      setFileContent("")
      return () => {
        cancelled = true
      }
    }

    readFile(filePath)
      .then((content) => {
        if (!cancelled) {
          setFileContent(content)
        }
      })
      .catch((err) => {
        if (cancelled) {
          return
        }
        const appError = toAppError(err)
        const hintLine = appError.hint ? `\n${appError.hint}` : ""
        setFileContent(`${appError.title}\n${appError.detail}${hintLine}`)
      })

    return () => {
      cancelled = true
    }
  }, [filePath, setFileContent])

  return (
    <div className="flex h-full flex-col bg-[#FAF9F5]">
      <div className="flex-1 min-w-0 overflow-auto">
        <FilePreview
          key={filePath}
          filePath={filePath}
          textContent={fileContent}
          flatWorkspaceSurface
          workspaceHeader={{
            onClose: () => closeWorkspaceTab(activeWorkspaceTabId),
          }}
        />
      </div>
    </div>
  )
}
