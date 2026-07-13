import type { ComponentType } from "react"
import { useEffect, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import {
  writeCaseFileIfFingerprint,
  type FileFingerprint,
} from "@/commands/fs"
import { FilePreview } from "@/components/editor/file-preview"
import { PlainTextEditor } from "@/components/editor/plain-text-editor"
import {
  MarkdownEditorToolbar,
  type MarkdownEditMode,
} from "@/components/editor/markdown-editor-toolbar"
import { MarkdownDocumentActions } from "@/components/editor/markdown-document-actions"
import { MarkdownVersionPanel } from "@/components/editor/markdown-version-panel"
import { MarkdownDiffViewer } from "@/components/editor/markdown-diff-viewer"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import { getFileName } from "@/lib/path-utils"
import { saveVersion, type SavedVersion } from "@/lib/draft-versions"
import { readStableTextFile } from "@/lib/editor-file-session"
import { useAppStore } from "@/stores/app-store"
import {
  confirmDiscardDirtyDocuments,
  useEditorSessionStore,
} from "@/stores/editor-session-store"
import { showErrorToast, showToast } from "@/stores/toast-store"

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

export function DraftEditor({ filePath }: DraftEditorProps) {
  const setSelectedFile = useAppStore((state) => state.setSelectedFile)
  const currentCasePath = useAppStore((state) => state.currentCase?.path ?? null)
  const activeFileRef = useRef(filePath)
  const loadedFingerprintRef = useRef<FileFingerprint | null>(null)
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
  const [loading, setLoading] = useState(true)
  const [showVersions, setShowVersions] = useState(false)
  const [versionRefreshKey, setVersionRefreshKey] = useState(0)
  const [diffState, setDiffState] = useState<{
    contentA: string
    contentB: string
    versionA: SavedVersion
    versionB: SavedVersion
  } | null>(null)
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
    if (!currentCasePath) {
      return
    }
    if (dirty) {
      useEditorSessionStore.getState().markDirty({
        casePath: currentCasePath,
        filePath: activeFilePath,
      })
    } else {
      useEditorSessionStore.getState().clearDirty(currentCasePath, activeFilePath)
    }
  }, [activeFilePath, currentCasePath, dirty])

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

    if (
      dirty
      && currentCasePath
      && !confirmDiscardDirtyDocuments({
        casePath: currentCasePath,
        filePath: activeFileRef.current,
      })
    ) {
      setSelectedFile(activeFileRef.current)
      return
    }

    if (savedResetTimerRef.current) {
      window.clearTimeout(savedResetTimerRef.current)
      savedResetTimerRef.current = null
    }

    setActiveFilePath(filePath)
    loadedFingerprintRef.current = null
    setContent("")
    setDirty(false)
    setSaved(false)
    setError("")
    setIsEditing(false)
    setMarkdownEditMode("rich")
    setShowVersions(false)
    setVersionRefreshKey(0)
    setDiffState(null)
    setLoading(true)
    setMilkdownRuntimeError("")
    milkdownHandleRef.current = null
  }, [currentCasePath, dirty, filePath, setSelectedFile])

  useEffect(() => {
    let cancelled = false

    async function loadContent() {
      setLoading(true)

      try {
        const snapshot = await readStableTextFile(activeFilePath)
        if (!cancelled) {
          loadedFingerprintRef.current = snapshot.fingerprint
          setContent(snapshot.content)
          setDirty(false)
          setSaved(false)
          setError("")
          setLoading(false)
        }
      } catch (loadError) {
        if (!cancelled) {
          loadedFingerprintRef.current = null
          setContent("")
          setError(`加载文件失败：${String(loadError)}`)
          setLoading(false)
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

    void import("@/components/editor/milkdown-editor")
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

  function handleChange(markdown: string) {
    setContent(markdown)
    setDirty(true)
    setSaved(false)
    setError("")
  }

  function getLatestRichMarkdown() {
    const latestMarkdown = milkdownHandleRef.current?.getMarkdown()
    if (typeof latestMarkdown === "string" && latestMarkdown !== content) {
      setContent(latestMarkdown)
      setDirty(true)
      setSaved(false)
      return latestMarkdown
    }

    return latestMarkdown ?? content
  }

  function handleMarkdownModeChange(nextMode: MarkdownEditMode) {
    if (nextMode === markdownEditMode) {
      return
    }

    if (markdownEditMode === "rich" && isMarkdownFile) {
      getLatestRichMarkdown()
    }

    setMarkdownEditMode(nextMode)
  }

  function handleEditingToggle() {
    if (isEditing && markdownEditMode === "rich" && isMarkdownFile) {
      getLatestRichMarkdown()
    }

    setMilkdownRuntimeError("")
    setIsEditing((value) => !value)
  }

  async function persistMarkdown(markdown: string) {
    setSaving(true)
    setError("")

    try {
      if (!currentCasePath || !loadedFingerprintRef.current) {
        throw new Error("缺少文件加载指纹，无法安全保存。")
      }
      loadedFingerprintRef.current = await writeCaseFileIfFingerprint(
        currentCasePath,
        activeFilePath,
        markdown,
        loadedFingerprintRef.current,
      )
      setContent(markdown)
      setDirty(false)
      setSaved(true)
      if (savedResetTimerRef.current) {
        window.clearTimeout(savedResetTimerRef.current)
      }
      savedResetTimerRef.current = window.setTimeout(() => {
        setSaved(false)
        savedResetTimerRef.current = null
      }, 2000)
      return true
    } catch (saveError) {
      setError(`保存失败：${String(saveError)}`)
      return false
    } finally {
      setSaving(false)
    }
  }

  async function handleSaveNow() {
    if (loading) {
      return
    }

    const nextMarkdown =
      isEditing && isMarkdownFile && markdownEditMode === "rich"
        ? getLatestRichMarkdown()
        : content

    await persistMarkdown(nextMarkdown)
  }

  async function handleSaveVersion(label: string) {
    const nextMarkdown =
      isEditing && isMarkdownFile && markdownEditMode === "rich"
        ? getLatestRichMarkdown()
        : content
    const shouldPersist = dirty || nextMarkdown !== content

    if (shouldPersist) {
      const persisted = await persistMarkdown(nextMarkdown)
      if (!persisted) {
        throw new Error("保存当前文档失败")
      }
    }

    try {
      await saveVersion(activeFilePath, label)
      setVersionRefreshKey((value) => value + 1)
      showToast(`已存为版本：${label}`, "success")
    } catch (err) {
      showErrorToast(err, { operation: "保存版本" })
      throw err
    }
  }

  const statusText = loading
    ? "加载中..."
    : saving
      ? "保存中..."
      : saved
        ? "已保存"
        : dirty
          ? "未保存"
          : "就绪"

  if (diffState) {
    return <MarkdownDiffViewer {...diffState} onClose={() => setDiffState(null)} />
  }

  return (
    <div className="flex h-full flex-col">
      <MarkdownEditorToolbar
        title={
          <TruncatedTextTooltip
            text={getFileName(activeFilePath)}
            tooltipText={activeFilePath}
            className="text-sm font-medium"
            tooltipClassName="max-w-md"
            align="start"
          />
        }
        statusText={statusText}
        isEditing={isEditing}
        markdownEditMode={markdownEditMode}
        showMarkdownModeToggle={isMarkdownFile}
        editToggleAriaLabel="切换草稿编辑模式"
        onMarkdownModeChange={handleMarkdownModeChange}
        onToggleEditing={handleEditingToggle}
        onSave={handleSaveNow}
        saveDisabled={saving || !dirty || loading}
        extraActions={
          <MarkdownDocumentActions
            getMarkdown={() =>
              isEditing && isMarkdownFile && markdownEditMode === "rich"
                ? getLatestRichMarkdown()
                : content
            }
            filePath={activeFilePath}
            showVersions={showVersions}
            onSaveVersion={handleSaveVersion}
            onToggleVersions={() => setShowVersions((value) => !value)}
          />
        }
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-h-0 flex-1 flex-col p-4">
          {loading ? (
            <div className="flex min-h-0 flex-1 items-center justify-center gap-2 rounded-xl border bg-background text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>加载中...</span>
            </div>
          ) : isEditing ? (
            isMarkdownFile && markdownEditMode === "rich" && !hasMilkdownError ? (
              MilkdownEditorComponent ? (
                <div className="draft-print-target min-h-0 flex-1 overflow-auto rounded-xl border bg-background p-4">
                  <MilkdownEditorComponent
                    key={activeFilePath}
                    editorKey={activeFilePath}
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
            ) : (
              <PlainTextEditor value={content} onChange={handleChange} onSave={handleSaveNow} />
            )
          ) : (
            <div className="min-h-0 flex-1 overflow-auto rounded-xl border bg-background">
              <FilePreview filePath={activeFilePath} textContent={content} hideContentHeader />
            </div>
          )}

          {error ? <p className="mt-3 text-sm text-destructive">{error}</p> : null}
          {isEditing && isMarkdownFile && hasMilkdownError ? (
            <p className="mt-3 text-sm text-amber-700">{milkdownLoadError || milkdownRuntimeError}</p>
          ) : null}
        </div>

        {showVersions ? (
          <MarkdownVersionPanel
            filePath={activeFilePath}
            refreshKey={versionRefreshKey}
            onCompare={(contentA, contentB, versionA, versionB) => {
              setDiffState({ contentA, contentB, versionA, versionB })
              setShowVersions(false)
            }}
            onClose={() => setShowVersions(false)}
          />
        ) : null}
      </div>
    </div>
  )
}
