import { useEffect, useState } from "react"
import { useAppStore } from "@/stores/app-store"
import { readFile } from "@/commands/fs"
import { getFileCategory, isBinary } from "@/lib/file-types"
import { FilePreview } from "@/components/editor/file-preview"
import { toAppError } from "@/lib/app-error"
import type { WorkspacePaneId } from "@/types/workspace"

export function PreviewPanel({
  paneId,
  tabId,
  filePath,
}: {
  paneId: WorkspacePaneId
  tabId: string
  filePath: string
}) {
  const [fileContent, setFileContent] = useState("")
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
  }, [filePath])

  return (
    <div className="flex h-full flex-col bg-[#FAF9F5]">
      <div className="flex-1 min-w-0 overflow-auto">
        <FilePreview
          key={filePath}
          filePath={filePath}
          textContent={fileContent}
          flatWorkspaceSurface
          workspaceHeader={{
            onClose: () => closeWorkspaceTab(paneId, tabId),
          }}
        />
      </div>
    </div>
  )
}
