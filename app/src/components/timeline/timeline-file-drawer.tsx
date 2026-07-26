import { useEffect, useMemo, useState } from "react"
import { readFile } from "@/commands/fs"
import { FilePreview } from "@/components/editor/file-preview"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@/components/ui/drawer"
import { ScrollArea } from "@/components/ui/scroll-area"
import { toAppError } from "@/lib/app-error"
import { getFileCategory, isBinary } from "@/lib/file-types"
import { getFileName, normalizePath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { useTimelineEventsStore } from "@/stores/timeline-events-store"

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

function fileMatchesReference(filePath: string, reference: string) {
  const normalizedFile = normalizePath(filePath)
  const normalizedReference = normalizePath(reference).replace(/^\/+/, "")
  return normalizedReference.length > 0 && (
    normalizedFile === normalizedReference
    || normalizedFile.endsWith(`/${normalizedReference}`)
  )
}

export function TimelineFileDrawer() {
  const openFileTab = useAppStore((state) => state.openFileTab)
  const setFileContent = useAppStore((state) => state.setFileContent)
  const previewFile = useTimelineEventsStore((state) => state.previewFile)
  const events = useTimelineEventsStore((state) => state.events)
  const setPreviewFile = useTimelineEventsStore((state) => state.setPreviewFile)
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
  const fileEvents = useMemo(() => (
    previewFile
      ? events.filter((event) => event.refs.some((reference) => fileMatchesReference(previewFile, reference)))
      : []
  ), [events, previewFile])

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
  const fileName = previewFile ? getFileName(previewFile) : "时间线来源预览"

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
      <DrawerContent className="timeline-file-drawer skills-reference-surface bg-[var(--skill-card)] text-[var(--skill-foreground)] shadow-[-18px_0_50px_rgb(37_38_34_/_12%)]">
        <DrawerTitle className="sr-only">预览 {fileName}</DrawerTitle>
        <DrawerDescription className="sr-only">
          时间线来源文件预览，可关闭或在文件标签页中打开。
        </DrawerDescription>
        {previewFile ? (
          <>
            <div className="min-h-0 min-w-0 flex-[3] overflow-hidden">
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

            <section className="flex min-h-32 max-h-[38%] flex-[2] flex-col border-t border-[var(--skill-border)] bg-[var(--skill-canvas)]">
              <div className="flex shrink-0 items-center justify-between gap-3 px-4 py-2.5">
                <h2 className="text-xs font-medium">本文件关联事件</h2>
                <span className="rounded-full bg-[#E7E4DB] px-2 py-0.5 text-[10px] tabular-nums text-[#5F625D] dark:bg-[var(--skill-muted)] dark:text-[var(--skill-muted-foreground)]">
                  {fileEvents.length} 条
                </span>
              </div>
              {fileEvents.length === 0 ? (
                <div className="flex min-h-0 flex-1 items-center justify-center px-4 pb-4 text-center text-xs text-[var(--skill-muted-foreground)]">
                  该文件暂无关联的时间线事件
                </div>
              ) : (
                <ScrollArea className="min-h-0 flex-1">
                  <div className="space-y-2 px-4 pb-4">
                    {fileEvents.map((event) => (
                      <article
                        key={event.id}
                        className="rounded-[14px] border border-[var(--skill-border)] bg-[#F6F4EF] px-3 py-2.5 dark:bg-[var(--skill-card)]"
                      >
                        <span className="inline-flex rounded-full bg-[#E7E4DB] px-2 py-0.5 text-[10px] text-[#5F625D] dark:bg-[var(--skill-muted)] dark:text-[var(--skill-muted-foreground)]">
                          {event.date === "unknown" ? "日期不明" : event.date}
                        </span>
                        <p className="mt-1.5 text-xs leading-5">{event.event}</p>
                      </article>
                    ))}
                  </div>
                </ScrollArea>
              )}
            </section>
          </>
        ) : null}
      </DrawerContent>
    </Drawer>
  )
}
