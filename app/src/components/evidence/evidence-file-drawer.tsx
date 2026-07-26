import { useEffect, useMemo, useState } from "react"
import { readFile } from "@/commands/fs"
import { FilePreview } from "@/components/editor/file-preview"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@/components/ui/drawer"
import { toAppError } from "@/lib/app-error"
import { getFileCategory, isBinary } from "@/lib/file-types"
import { getFileName } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { useEvidenceBookStore } from "@/stores/evidence-book-store"

interface DrawerTextState {
  filePath: string
  content: string
  loading: boolean
  error: string | null
}

function formatReadError(error: unknown) {
  const appError = toAppError(error)
  return appError.hint
    ? `${appError.title}：${appError.detail}（${appError.hint}）`
    : `${appError.title}：${appError.detail}`
}

export function EvidenceFileDrawer() {
  const openFileTab = useAppStore((state) => state.openFileTab)
  const setFileContent = useAppStore((state) => state.setFileContent)
  const previewFile = useEvidenceBookStore((state) => state.previewFile)
  const setPreviewFile = useEvidenceBookStore((state) => state.setPreviewFile)
  const [textState, setTextState] = useState<DrawerTextState>({
    filePath: "",
    content: "",
    loading: false,
    error: null,
  })

  const fileCategory = useMemo(
    () => previewFile ? getFileCategory(previewFile) : null,
    [previewFile],
  )
  const needsTextRead = fileCategory ? !isBinary(fileCategory) : false
  const currentTextState = previewFile && textState.filePath === previewFile
    ? textState
    : {
        filePath: previewFile ?? "",
        content: "",
        loading: needsTextRead,
        error: null,
      }

  useEffect(() => {
    if (!previewFile) {
      return
    }

    if (!needsTextRead) {
      setTextState({
        filePath: previewFile,
        content: "",
        loading: false,
        error: null,
      })
      return
    }

    let cancelled = false
    const loadingPath = previewFile
    setTextState({
      filePath: loadingPath,
      content: "",
      loading: true,
      error: null,
    })

    void readFile(loadingPath)
      .then((content) => {
        if (!cancelled) {
          setTextState({
            filePath: loadingPath,
            content,
            loading: false,
            error: null,
          })
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setTextState({
            filePath: loadingPath,
            content: "",
            loading: false,
            error: formatReadError(error),
          })
        }
      })

    return () => {
      cancelled = true
    }
  }, [needsTextRead, previewFile])

  function handleOpenInTab() {
    if (!previewFile || !openFileTab(previewFile)) {
      return
    }

    setFileContent(currentTextState.content)
    setPreviewFile(null)
  }

  const previewStatus = currentTextState.loading
    ? "正在读取文件..."
    : currentTextState.error
  const fileName = previewFile ? getFileName(previewFile) : "证据文件预览"

  return (
    <Drawer
      open={Boolean(previewFile)}
      onOpenChange={(open) => {
        if (!open) {
          setPreviewFile(null)
        }
      }}
      swipeDirection="right"
      showSwipeHandle
    >
      <DrawerContent className="evidence-file-drawer skills-reference-surface bg-[var(--skill-card)] text-[var(--skill-foreground)] shadow-[-18px_0_50px_rgb(37_38_34_/_12%)]">
        <DrawerTitle className="sr-only">预览 {fileName}</DrawerTitle>
        <DrawerDescription className="sr-only">
          证据文件预览，可关闭或在文件标签页中打开。
        </DrawerDescription>
        {previewFile ? (
          <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
            <FilePreview
              key={previewFile}
              filePath={previewFile}
              textContent={currentTextState.content}
              hideContentHeader
              hideExtractionAction
              workspaceHeader={{
                onClose: () => setPreviewFile(null),
                onOpenInTab: handleOpenInTab,
                status: previewStatus,
                statusVariant: currentTextState.error ? "error" : "default",
                surfaceClassName: "bg-[#F2EEE6]",
              }}
            />
          </div>
        ) : null}
      </DrawerContent>
    </Drawer>
  )
}
