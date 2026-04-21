import type { ComponentType } from "react"
import { useEffect, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import { readFile, writeFile } from "@/commands/fs"
import { FilePreview } from "@/components/editor/file-preview"
import { PlainTextEditor } from "@/components/editor/plain-text-editor"
import { getFileName } from "@/lib/path-utils"
import { DraftToolbar } from "@/components/draft/draft-toolbar"
import { DraftVersionPanel } from "@/components/draft/draft-version-panel"
import { DraftDiffViewer } from "@/components/draft/draft-diff-viewer"
import { saveVersion, type DraftVersion } from "@/lib/draft-versions"
import { showToast } from "@/stores/toast-store"

interface DraftEditorProps {
  filePath: string
}

interface MilkdownEditorProps {
  editorKey: string
  initialValue: string
  onChange: (next: string) => void
  onReady?: (handle: MilkdownEditorHandle | null) => void
}

interface MilkdownEditorHandle {
  getMarkdown: () => string
}

type MarkdownEditMode = "rich" | "source"

export function DraftEditor({ filePath }: DraftEditorProps) {
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [content, setContent] = useState("")
  const [isEditing, setIsEditing] = useState(false)
  const [markdownEditMode, setMarkdownEditMode] = useState<MarkdownEditMode>("rich")
  const [showVersions, setShowVersions] = useState(false)
  const [versionRefreshKey, setVersionRefreshKey] = useState(0)
  const [diffState, setDiffState] = useState<{
    contentA: string
    contentB: string
    versionA: DraftVersion
    versionB: DraftVersion
  } | null>(null)
  const [MilkdownEditorComponent, setMilkdownEditorComponent] =
    useState<ComponentType<MilkdownEditorProps> | null>(null)

  const milkdownHandleRef = useRef<MilkdownEditorHandle | null>(null)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingMarkdownRef = useRef("")
  const hasChangesRef = useRef(false)

  useEffect(() => {
    setLoading(true)
    setContent("")
    setIsEditing(false)
    setMarkdownEditMode("rich")
    pendingMarkdownRef.current = ""
    milkdownHandleRef.current = null
    hasChangesRef.current = false
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }

    readFile(filePath)
      .then((content) => {
        setContent(content)
        pendingMarkdownRef.current = content
      })
      .catch((err) =>
        showToast(`加载失败：${err instanceof Error ? err.message : String(err)}`, "error"),
      )
      .finally(() => setLoading(false))
  }, [filePath])

  useEffect(() => {
    if (!isEditing || MilkdownEditorComponent) return
    void import("@/components/editor/milkdown-editor")
      .then((module) => setMilkdownEditorComponent(() => module.MilkdownEditor))
      .catch((err) => showToast(`加载编辑器失败：${String(err)}`, "error"))
  }, [MilkdownEditorComponent, isEditing])

  useEffect(() => {
    return () => {
      if (saveTimerRef.current && hasChangesRef.current) {
        clearTimeout(saveTimerRef.current)
        void writeFile(filePath, pendingMarkdownRef.current)
      }
    }
  }, [filePath])

  async function persistMarkdown(markdown: string): Promise<boolean> {
    setSaving(true)
    try {
      await writeFile(filePath, markdown)
      if (pendingMarkdownRef.current === markdown) {
        hasChangesRef.current = false
      }
      return true
    } catch (err) {
      showToast(`保存失败：${err instanceof Error ? err.message : String(err)}`, "error")
      return false
    } finally {
      setSaving(false)
    }
  }

  function scheduleAutosave(markdown: string) {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null
      void persistMarkdown(markdown)
    }, 1500)
  }

  function applyMarkdownChange(markdown: string) {
    setContent(markdown)
    pendingMarkdownRef.current = markdown
    hasChangesRef.current = true
    scheduleAutosave(markdown)
  }

  function handleChange(markdown: string) {
    applyMarkdownChange(markdown)
  }

  function getMarkdown() {
    return milkdownHandleRef.current?.getMarkdown() ?? pendingMarkdownRef.current
  }

  function syncRichMarkdown() {
    const latestMarkdown = getMarkdown()
    if (latestMarkdown !== content) {
      applyMarkdownChange(latestMarkdown)
    } else {
      pendingMarkdownRef.current = latestMarkdown
    }
    return latestMarkdown
  }

  function handleMarkdownModeChange(nextMode: MarkdownEditMode) {
    if (nextMode === markdownEditMode) {
      return
    }

    if (markdownEditMode === "rich") {
      syncRichMarkdown()
    }

    setMarkdownEditMode(nextMode)
  }

  function handleEditingToggle() {
    if (isEditing && markdownEditMode === "rich") {
      syncRichMarkdown()
    }

    setIsEditing((value) => !value)
  }

  async function handleSaveNow() {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    await persistMarkdown(pendingMarkdownRef.current)
  }

  async function handleSaveVersion(label: string) {
    const latestMarkdown =
      isEditing && markdownEditMode === "rich" ? syncRichMarkdown() : pendingMarkdownRef.current

    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }

    const persisted = await persistMarkdown(latestMarkdown)
    if (!persisted) {
      throw new Error("保存当前草稿失败")
    }

    try {
      await saveVersion(filePath, label)
      setVersionRefreshKey((value) => value + 1)
      showToast(`已存为版本：${label}`, "success")
    } catch (err) {
      showToast(`保存版本失败：${err instanceof Error ? err.message : String(err)}`, "error")
      throw err
    }
  }

  if (diffState) {
    return <DraftDiffViewer {...diffState} onClose={() => setDiffState(null)} />
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center border-b px-4 py-2 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{getFileName(filePath)}</span>
        {saving && <span className="ml-2 text-[10px]">保存中...</span>}
      </div>

      <DraftToolbar
        getMarkdown={getMarkdown}
        filePath={filePath}
        isEditing={isEditing}
        markdownEditMode={markdownEditMode}
        showVersions={showVersions}
        onMarkdownModeChange={handleMarkdownModeChange}
        onToggleEditing={handleEditingToggle}
        onSaveVersion={handleSaveVersion}
        onToggleVersions={() => setShowVersions((v) => !v)}
      />

      <div className="flex flex-1 overflow-hidden">
        <div className="flex min-h-0 flex-1 flex-col p-4">
          {loading ? (
            <div className="flex min-h-0 flex-1 items-center justify-center gap-2 rounded-xl border bg-background text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>加载中...</span>
            </div>
          ) : isEditing && markdownEditMode === "rich" ? (
            MilkdownEditorComponent ? (
              <div className="draft-print-target min-h-0 flex-1 overflow-auto rounded-xl border bg-background p-4">
                <MilkdownEditorComponent
                  key={filePath}
                  editorKey={filePath}
                  initialValue={content}
                  onChange={handleChange}
                  onReady={(handle) => {
                    milkdownHandleRef.current = handle
                  }}
                />
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 items-center justify-center gap-2 rounded-xl border bg-background text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>正在初始化编辑器...</span>
              </div>
            )
          ) : isEditing ? (
            <PlainTextEditor value={content} onChange={handleChange} onSave={handleSaveNow} />
          ) : (
            <div className="min-h-0 flex-1 overflow-auto rounded-xl border bg-background">
              <FilePreview filePath={filePath} textContent={content} />
            </div>
          )}
        </div>

        {showVersions && (
          <DraftVersionPanel
            filePath={filePath}
            refreshKey={versionRefreshKey}
            onCompare={(contentA, contentB, versionA, versionB) => {
              setDiffState({ contentA, contentB, versionA, versionB })
              setShowVersions(false)
            }}
            onClose={() => setShowVersions(false)}
          />
        )}
      </div>
    </div>
  )
}
