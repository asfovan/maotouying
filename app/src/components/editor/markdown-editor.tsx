import { useEffect, useRef, useState } from "react"
import { Edit3, Save } from "lucide-react"
import { readFile, writeFile } from "@/commands/fs"
import { Button } from "@/components/ui/button"
import { FilePreview } from "@/components/editor/file-preview"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import { getFileName } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"

interface MarkdownEditorProps {
  filePath: string
}

export function MarkdownEditor({ filePath }: MarkdownEditorProps) {
  const setSelectedFile = useAppStore((s) => s.setSelectedFile)
  const activeFileRef = useRef(filePath)
  const [activeFilePath, setActiveFilePath] = useState(filePath)
  const [content, setContent] = useState("")
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState("")
  const [isEditing, setIsEditing] = useState(false)

  useEffect(() => {
    activeFileRef.current = activeFilePath
  }, [activeFilePath])

  useEffect(() => {
    if (filePath === activeFileRef.current) {
      return
    }

    if (dirty && !window.confirm("未保存的修改将丢失，是否继续？")) {
      setSelectedFile(activeFileRef.current)
      return
    }

    setActiveFilePath(filePath)
    setDirty(false)
    setSaved(false)
    setError("")
    setIsEditing(false)
  }, [dirty, filePath, setSelectedFile])

  useEffect(() => {
    let cancelled = false

    async function loadContent() {
      try {
        const nextContent = await readFile(activeFilePath)
        if (!cancelled) {
          setContent(nextContent)
          setDirty(false)
          setError("")
          setIsEditing(false)
        }
      } catch (loadError) {
        if (!cancelled) {
          setContent("")
          setError(`加载文件失败：${String(loadError)}`)
        }
      }
    }

    void loadContent()

    return () => {
      cancelled = true
    }
  }, [activeFilePath])

  async function handleSave() {
    setSaving(true)
    setError("")

    try {
      await writeFile(activeFilePath, content)
      setDirty(false)
      setSaved(true)
      window.setTimeout(() => setSaved(false), 2000)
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
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isEditing}
                    onClick={() => setIsEditing((value) => !value)}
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
                    disabled={saving || !dirty}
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
        {isEditing ? (
          <textarea
            value={content}
            onChange={(event) => {
              setContent(event.target.value)
              setDirty(true)
            }}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
                event.preventDefault()
                void handleSave()
              }
            }}
            className="min-h-0 flex-1 w-full resize-none rounded-xl border bg-background p-4 font-mono text-sm leading-6 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
            spellCheck={false}
          />
        ) : (
          <div className="min-h-0 flex-1 overflow-auto rounded-xl border bg-background">
            <FilePreview filePath={activeFilePath} textContent={content} />
          </div>
        )}
        {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
      </div>
    </div>
  )
}
