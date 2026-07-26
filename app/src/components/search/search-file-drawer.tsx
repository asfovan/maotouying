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
import { useSearchView } from "./search-view-context"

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

export function SearchFileDrawer() {
  const openFileTab = useAppStore((state) => state.openFileTab)
  const setFileContent = useAppStore((state) => state.setFileContent)
  const { drawerFilePath, setDrawerFilePath } = useSearchView()
  const [textState, setTextState] = useState<DrawerTextState>({
    filePath: "",
    content: "",
    loading: false,
    error: null,
  })

  const fileCategory = useMemo(
    () => drawerFilePath ? getFileCategory(drawerFilePath) : null,
    [drawerFilePath],
  )
  const needsTextRead = fileCategory ? !isBinary(fileCategory) : false
  const currentTextState = drawerFilePath && textState.filePath === drawerFilePath
    ? textState
    : {
        filePath: drawerFilePath ?? "",
        content: "",
        loading: needsTextRead,
        error: null,
      }

  useEffect(() => {
    if (!drawerFilePath) {
      return
    }

    if (!needsTextRead) {
      setTextState({
        filePath: drawerFilePath,
        content: "",
        loading: false,
        error: null,
      })
      return
    }

    let cancelled = false
    const loadingPath = drawerFilePath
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
  }, [drawerFilePath, needsTextRead])

  function handleOpenInTab() {
    if (!drawerFilePath || !openFileTab(drawerFilePath)) {
      return
    }

    setFileContent(currentTextState.content)
    setDrawerFilePath(null)
  }

  const previewStatus = currentTextState.loading
    ? "正在读取文件..."
    : currentTextState.error
  const fileName = drawerFilePath ? getFileName(drawerFilePath) : "文件预览"

  return (
    <Drawer
      open={Boolean(drawerFilePath)}
      onOpenChange={(open) => {
        if (!open) {
          setDrawerFilePath(null)
        }
      }}
      swipeDirection="right"
      showSwipeHandle
    >
      <DrawerContent className="search-file-drawer skills-reference-surface bg-[var(--skill-card)] text-[var(--skill-foreground)] shadow-[-18px_0_50px_rgb(37_38_34_/_12%)]">
        <DrawerTitle className="sr-only">预览 {fileName}</DrawerTitle>
        <DrawerDescription className="sr-only">
          搜索结果文件预览，可关闭或在文件标签页中打开。
        </DrawerDescription>
        {drawerFilePath ? (
          <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
            <FilePreview
              key={drawerFilePath}
              filePath={drawerFilePath}
              textContent={currentTextState.content}
              hideContentHeader
              hideExtractionAction
              workspaceHeader={{
                onClose: () => setDrawerFilePath(null),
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
