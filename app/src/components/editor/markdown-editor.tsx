import type { ComponentType } from "react"
import { useEffect, useRef, useState } from "react"
import { Edit3, Loader2, Save } from "lucide-react"
import { readFile, writeFile } from "@/commands/fs"
import { Button } from "@/components/ui/button"
import { FilePreview } from "@/components/editor/file-preview"
import { PlainTextEditor } from "@/components/editor/plain-text-editor"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import { getFileName } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"

interface MarkdownEditorProps {
  filePath: string
}

interface MilkdownEditorProps {
  editorKey: string
  initialValue: string
  onChange: (next: string) => void
  onError?: (message: string) => void
  onReady?: (handle: MilkdownEditorHandle | null) => void
}

interface MilkdownEditorHandle {
  getMarkdown: () => string
}

type MarkdownEditMode = "rich" | "source"

export function MarkdownEditor({ filePath }: MarkdownEditorProps) {
  const setSelectedFile = useAppStore((s) => s.setSelectedFile)
  const activeFileRef = useRef(filePath)
  const savedResetTimerRef = useRef<number | null>(null)
  const milkdownHandleRef = useRef<MilkdownEditorHandle | null>(null)
  const [activeFilePath, setActiveFilePath] = useState(filePath)
  const [content, setContent] = useState("")
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState("")
  const [isEditing, setIsEditing] = useState(false)
  const [markdownEditMode, setMarkdownEditMode] = useState<MarkdownEditMode>("rich")
  const [isLoadingContent, setIsLoadingContent] = useState(true)
  const [MilkdownEditorComponent, setMilkdownEditorComponent] =
    useState<ComponentType<MilkdownEditorProps> | null>(null)
  const [milkdownLoadError, setMilkdownLoadError] = useState("")
  const [milkdownRuntimeError, setMilkdownRuntimeError] = useState("")

  const isMarkdownFile = /\.md$/i.test(activeFilePath)
  const hasMilkdownError = Boolean(milkdownLoadError || milkdownRuntimeError)

  useEffect(() => {
    activeFileRef.current = activeFilePath
  }, [activeFilePath])

  useEffect(() => {
    return () => {
      if (savedResetTimerRef.current) {
        window.clearTimeout(savedResetTimerRef.current)
      }
      milkdownHandleRef.current = null
    }
  }, [])

  useEffect(() => {
    if (filePath === activeFileRef.current) {
      return
    }

    if (dirty && !window.confirm("未保存的修改将丢失，是否继续？")) {
      setSelectedFile(activeFileRef.current)
      return
    }

    setActiveFilePath(filePath)
    setContent("")
    setDirty(false)
    setSaved(false)
    setError("")
    setIsEditing(false)
    setIsLoadingContent(true)
    setMilkdownRuntimeError("")
    milkdownHandleRef.current = null
  }, [dirty, filePath, setSelectedFile])

  useEffect(() => {
    let cancelled = false

    async function loadContent() {
      setIsLoadingContent(true)

      try {
        const nextContent = await readFile(activeFilePath)
        if (!cancelled) {
          setContent(nextContent)
          setDirty(false)
          setError("")
          setIsLoadingContent(false)
        }
      } catch (loadError) {
        if (!cancelled) {
          setContent("")
          setError(`加载文件失败：${String(loadError)}`)
          setIsLoadingContent(false)
        }
      }
    }

    void loadContent()

    return () => {
      cancelled = true
    }
  }, [activeFilePath])

  useEffect(() => {
    if (!isEditing || !isMarkdownFile || MilkdownEditorComponent || milkdownLoadError) {
      return
    }

    let cancelled = false

    void import("./milkdown-editor")
      .then((module) => {
        if (!cancelled) {
          setMilkdownEditorComponent(() => module.MilkdownEditor)
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setMilkdownLoadError(`加载 Milkdown 失败：${String(loadError)}`)
        }
      })

    return () => {
      cancelled = true
    }
  }, [MilkdownEditorComponent, isEditing, isMarkdownFile, milkdownLoadError])

  function handleContentChange(nextContent: string) {
    setContent(nextContent)
    setDirty(true)
    setSaved(false)
  }

  function getLatestRichMarkdown() {
    const nextContent = milkdownHandleRef.current?.getMarkdown()
    if (typeof nextContent === "string" && nextContent !== content) {
      setContent(nextContent)
      setDirty(true)
      setSaved(false)
      return nextContent
    }

    return nextContent ?? content
  }

  function handleEditingToggle() {
    if (isEditing && isMarkdownFile && markdownEditMode === "rich") {
      getLatestRichMarkdown()
    }

    setMilkdownRuntimeError("")
    setIsEditing((value) => !value)
  }

  function handleMarkdownModeChange(nextMode: MarkdownEditMode) {
    if (nextMode === markdownEditMode) {
      return
    }

    if (markdownEditMode === "rich") {
      getLatestRichMarkdown()
    }

    setMarkdownEditMode(nextMode)
  }

  async function handleSave() {
    if (isLoadingContent) {
      return
    }

    setSaving(true)
    setError("")

    try {
      const nextContent =
        isEditing && isMarkdownFile && markdownEditMode === "rich"
          ? getLatestRichMarkdown()
          : content

      await writeFile(activeFilePath, nextContent)
      setDirty(false)
      setSaved(true)
      if (savedResetTimerRef.current) {
        window.clearTimeout(savedResetTimerRef.current)
      }
      savedResetTimerRef.current = window.setTimeout(() => {
        setSaved(false)
        savedResetTimerRef.current = null
      }, 2000)
    } catch (saveError) {
      setError(`保存失败：${String(saveError)}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between border-b px-4 py-2">
        <div className="min-w-0">
          <TruncatedTextTooltip
            text={getFileName(activeFilePath)}
            tooltipText={activeFilePath}
            className="text-sm font-medium"
            tooltipClassName="max-w-md"
            align="start"
          />
          <div className="text-xs text-muted-foreground">
            {saving ? "保存中..." : saved ? "已保存" : dirty ? "未保存" : "就绪"}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <TooltipProvider>
            {isEditing && isMarkdownFile ? (
              <div className="flex items-center rounded-lg border bg-muted/40 p-0.5">
                <Button
                  type="button"
                  variant={markdownEditMode === "rich" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => handleMarkdownModeChange("rich")}
                >
                  富编辑
                </Button>
                <Button
                  type="button"
                  variant={markdownEditMode === "source" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => handleMarkdownModeChange("source")}
                >
                  Markdown 源码
                </Button>
              </div>
            ) : null}
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isEditing}
                    onClick={handleEditingToggle}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                      isEditing ? "bg-primary" : "bg-muted"
                    }`}
                    aria-label="切换编辑模式"
                  />
                }
              >
                <span
                  className={`inline-flex h-5 w-5 items-center justify-center rounded-full bg-background text-muted-foreground shadow-sm transition-transform ${
                    isEditing ? "translate-x-5" : "translate-x-0.5"
                  }`}
                >
                  <Edit3 className="h-3 w-3" />
                </span>
              </TooltipTrigger>
              <TooltipContent>{isEditing ? "关闭编辑" : "开启编辑"}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    onClick={handleSave}
                    disabled={saving || !dirty || isLoadingContent}
                  />
                }
              >
                <Save className="h-4 w-4" />
              </TooltipTrigger>
              <TooltipContent>保存</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col p-4">
        {isLoadingContent ? (
          <div className="flex min-h-0 flex-1 items-center justify-center rounded-xl border bg-background text-sm text-muted-foreground">
            <div className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>正在加载文件...</span>
            </div>
          </div>
        ) : isEditing ? (
          isMarkdownFile && markdownEditMode === "rich" && !hasMilkdownError ? (
            MilkdownEditorComponent ? (
              <MilkdownEditorComponent
                key={activeFilePath}
                editorKey={activeFilePath}
                initialValue={content}
                onChange={handleContentChange}
                onError={setMilkdownRuntimeError}
                onReady={(handle) => {
                  milkdownHandleRef.current = handle
                }}
              />
            ) : (
              <div className="flex min-h-0 flex-1 items-center justify-center rounded-xl border bg-background text-sm text-muted-foreground">
                <div className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>正在加载编辑器...</span>
                </div>
              </div>
            )
          ) : (
            <PlainTextEditor value={content} onChange={handleContentChange} onSave={handleSave} />
          )
        ) : (
          <div className="min-h-0 flex-1 overflow-auto rounded-xl border bg-background">
            <FilePreview filePath={activeFilePath} textContent={content} />
          </div>
        )}
        {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
        {isEditing && isMarkdownFile && hasMilkdownError ? (
          <p className="mt-3 text-sm text-amber-700">{milkdownLoadError || milkdownRuntimeError}</p>
        ) : null}
      </div>
    </div>
  )
}
