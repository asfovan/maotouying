import type { ComponentType } from "react"
import { useEffect, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import {
  writeCaseFileIfFingerprint,
  type FileFingerprint,
} from "@/commands/fs"
import { FilePreview } from "@/components/editor/file-preview"
import { LargeMarkdownPreview } from "@/components/markdown/large-markdown-preview"
import { PlainTextEditor } from "@/components/editor/plain-text-editor"
import type { PlainTextSelection } from "@/components/editor/plain-text-editor"
import {
  MarkdownEditorToolbar,
  type MarkdownEditMode,
  type MarkdownViewMode,
} from "@/components/editor/markdown-editor-toolbar"
import { MarkdownDocumentActions } from "@/components/editor/markdown-document-actions"
import { MarkdownVersionPanel } from "@/components/editor/markdown-version-panel"
import { MarkdownDiffViewer } from "@/components/editor/markdown-diff-viewer"
import { getFileName } from "@/lib/path-utils"
import { saveVersion, type SavedVersion } from "@/lib/draft-versions"
import { readStableTextFile } from "@/lib/editor-file-session"
import { useAppStore } from "@/stores/app-store"
import {
  confirmDiscardDirtyDocuments,
  editorDocumentKey,
  useEditorSessionStore,
} from "@/stores/editor-session-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import { PkulawMarkdownActions } from "@/components/editor/pkulaw-markdown-actions"
import {
  PkulawSelectionActions,
  readPkulawSelectionWithin,
} from "@/components/editor/pkulaw-selection-actions"
import { usePkulawDocumentAction } from "@/hooks/use-pkulaw-document-action"
import type { PkulawMarkdownSelection } from "@/lib/pkulaw-document-actions"
import { useLargeMarkdownGuard } from "@/hooks/use-large-markdown-guard"

interface MilkdownEditorProps {
  editorKey: string
  initialValue: string
  flatWorkspaceSurface?: boolean
  onChange: (next: string) => void
  onError?: (message: string) => void
  onReady?: (handle: MilkdownEditorHandle | null) => void
}

interface MilkdownEditorHandle {
  getMarkdown: () => string
  getSelectionMarkdown: () => string | null
}

interface MarkdownEditorProps {
  filePath: string
  editorInstanceId: string
}

export function MarkdownEditor({ filePath, editorInstanceId }: MarkdownEditorProps) {
  const setSelectedFile = useAppStore((s) => s.setSelectedFile)
  const currentCasePath = useAppStore((s) => s.currentCase?.path ?? null)
  const activeFileRef = useRef(filePath)
  const loadedFingerprintRef = useRef<FileFingerprint | null>(null)
  const savedResetTimerRef = useRef<number | null>(null)
  const milkdownHandleRef = useRef<MilkdownEditorHandle | null>(null)
  const plainSelectionRef = useRef<PlainTextSelection | null>(null)
  const documentContentRef = useRef<HTMLDivElement | null>(null)
  const previewSelectionRef = useRef<PkulawMarkdownSelection | null>(null)
  const [activeFilePath, setActiveFilePath] = useState(filePath)
  const [content, setContent] = useState("")
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState("")
  const [isEditing, setIsEditing] = useState(false)
  const [markdownEditMode, setMarkdownEditMode] = useState<MarkdownEditMode>("rich")
  const [isLoadingContent, setIsLoadingContent] = useState(true)
  const [reloadToken, setReloadToken] = useState(0)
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
  const pkulawDocumentAction = usePkulawDocumentAction(activeFilePath)

  const isMarkdownFile = /\.md$/i.test(activeFilePath)
  // 判定与 DraftEditor 共用，且不受编辑态影响——编辑器渲染更贵，越是编辑态
  // 越需要降级。
  const { complexity: markdownComplexity, isOversized: isOversizedMarkdown } =
    useLargeMarkdownGuard(activeFilePath, content)
  const hasMilkdownError = Boolean(milkdownLoadError || milkdownRuntimeError)
  const documentSessionKey = currentCasePath
    ? editorDocumentKey(currentCasePath, activeFilePath)
    : null
  const fileRevision = useEditorSessionStore((state) =>
    documentSessionKey ? state.fileRevisions[documentSessionKey] : undefined,
  )
  const versionHistoryRequest = useEditorSessionStore((state) =>
    documentSessionKey ? state.versionHistoryRequests[documentSessionKey] : undefined,
  )
  const lastSeenRevisionRef = useRef(0)

  useEffect(() => {
    activeFileRef.current = activeFilePath
    previewSelectionRef.current = null
  }, [activeFilePath])

  useEffect(() => {
    if (!currentCasePath) {
      return
    }
    if (dirty) {
      useEditorSessionStore.getState().markDirty({
        casePath: currentCasePath,
        filePath: activeFilePath,
        ownerId: editorInstanceId,
      })
    } else {
      useEditorSessionStore.getState().clearDirty(
        currentCasePath,
        activeFilePath,
        editorInstanceId,
      )
    }
  }, [activeFilePath, currentCasePath, dirty, editorInstanceId])

  useEffect(() => {
    if (!currentCasePath) return
    if (dirty) {
      useEditorSessionStore.getState().publishDocumentSnapshot({
        casePath: currentCasePath,
        filePath: activeFilePath,
        ownerId: editorInstanceId,
        content,
        updatedAt: Date.now(),
      })
    } else {
      useEditorSessionStore.getState().clearDocumentSnapshot(
        currentCasePath,
        activeFilePath,
        editorInstanceId,
      )
    }
  }, [activeFilePath, content, currentCasePath, dirty, editorInstanceId])

  useEffect(() => {
    return () => {
      if (savedResetTimerRef.current) {
        window.clearTimeout(savedResetTimerRef.current)
      }
      milkdownHandleRef.current = null
      if (currentCasePath) {
        useEditorSessionStore.getState().clearDocumentSnapshot(
          currentCasePath,
          activeFileRef.current,
          editorInstanceId,
        )
        useEditorSessionStore.getState().releaseEdit(
          currentCasePath,
          activeFileRef.current,
          editorInstanceId,
        )
      }
    }
  }, [currentCasePath, editorInstanceId])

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
    setShowVersions(false)
    setVersionRefreshKey(0)
    setDiffState(null)
    setIsLoadingContent(true)
    setMarkdownEditMode("rich")
    setMilkdownRuntimeError("")
    milkdownHandleRef.current = null
  }, [currentCasePath, dirty, editorInstanceId, filePath, setSelectedFile])

  useEffect(() => {
    if (!currentCasePath || !versionHistoryRequest || !isMarkdownFile) {
      return
    }
    setVersionRefreshKey((value) => value + 1)
    setShowVersions(true)
    useEditorSessionStore.getState().consumeVersionHistoryRequest(
      currentCasePath,
      activeFilePath,
      versionHistoryRequest,
    )
  }, [activeFilePath, currentCasePath, isMarkdownFile, versionHistoryRequest])

  useEffect(() => {
    let cancelled = false

    async function loadContent() {
      setIsLoadingContent(true)

      try {
        const snapshot = await readStableTextFile(activeFilePath)
        if (!cancelled) {
          loadedFingerprintRef.current = snapshot.fingerprint
          setContent(snapshot.content)
          setDirty(false)
          setError("")
          setIsLoadingContent(false)
        }
      } catch (loadError) {
        if (!cancelled) {
          loadedFingerprintRef.current = null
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
  }, [activeFilePath, reloadToken])

  useEffect(() => {
    if (!fileRevision || fileRevision.revision <= lastSeenRevisionRef.current) {
      return
    }
    lastSeenRevisionRef.current = fileRevision.revision
    if (fileRevision.publisherId !== editorInstanceId && !dirty && !isEditing) {
      setReloadToken((value) => value + 1)
    }
  }, [dirty, editorInstanceId, fileRevision, isEditing])

  useEffect(() => {
    if (
      !isEditing
      || !isMarkdownFile
      || isOversizedMarkdown
      || MilkdownEditorComponent
      || milkdownLoadError
    ) {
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
  }, [MilkdownEditorComponent, isEditing, isMarkdownFile, isOversizedMarkdown, milkdownLoadError])

  function handleContentChange(nextContent: string) {
    setContent(nextContent)
    setDirty(true)
    setSaved(false)
    setError("")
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

  function getPkulawSelection(): PkulawMarkdownSelection | null {
    if (!isEditing) {
      return previewSelectionRef.current
        ?? readPkulawSelectionWithin(documentContentRef.current)
    }
    if (isMarkdownFile && markdownEditMode === "rich") {
      const text = milkdownHandleRef.current?.getSelectionMarkdown()
      return text ? { text } : null
    }
    return plainSelectionRef.current
  }

  async function handlePkulawAction(
    action: "verify_provisions" | "get_linked_content",
    selectionOverride?: PkulawMarkdownSelection | null,
  ) {
    const latestContent = isEditing && isMarkdownFile && markdownEditMode === "rich"
      ? getLatestRichMarkdown()
      : content
    if (dirty || latestContent !== content) {
      const persisted = await handleSave()
      if (!persisted) return
    }
    const selection = selectionOverride ?? getPkulawSelection()
    previewSelectionRef.current = null
    await pkulawDocumentAction.run({
      action,
      filePath: activeFilePath,
      content: latestContent,
      selection,
    })
  }

  function handleViewModeChange(nextMode: MarkdownViewMode) {
    const currentMode: MarkdownViewMode = isEditing ? markdownEditMode : "preview"
    if (nextMode === currentMode) {
      return
    }
    if (isOversizedMarkdown && nextMode !== "preview") {
      // 不写"请先拆分文档"：软件没有提供拆分入口，等于把无法执行的操作推给用户。
      showToast("这份文档篇幅太大，编辑会让软件卡住，目前只能阅读。", "warning")
      return
    }

    if (isEditing && isMarkdownFile && markdownEditMode === "rich") {
      getLatestRichMarkdown()
    }

    setMilkdownRuntimeError("")
    if (nextMode === "preview") {
      setIsEditing(false)
      if (!dirty && currentCasePath) {
        useEditorSessionStore.getState().releaseEdit(
          currentCasePath,
          activeFilePath,
          editorInstanceId,
        )
      }
      return
    }

    if (
      !isEditing
      && currentCasePath
      && !useEditorSessionStore.getState().claimEdit({
        casePath: currentCasePath,
        filePath: activeFilePath,
        ownerId: editorInstanceId,
      })
    ) {
      showToast("该文件正在另一分屏编辑，请先结束另一侧编辑。", "warning")
      return
    }

    setMarkdownEditMode(nextMode)
    setIsEditing(true)
  }

  async function handleSave() {
    if (isLoadingContent) {
      return false
    }

    const nextContent =
      isEditing && isMarkdownFile && markdownEditMode === "rich"
        ? getLatestRichMarkdown()
        : content

    setSaving(true)
    setError("")

    try {
      if (!currentCasePath || !loadedFingerprintRef.current) {
        throw new Error("缺少文件加载指纹，无法安全保存。")
      }
      loadedFingerprintRef.current = await writeCaseFileIfFingerprint(
        currentCasePath,
        activeFilePath,
        nextContent,
        loadedFingerprintRef.current,
      )
      setContent(nextContent)
      setDirty(false)
      setSaved(true)
      useEditorSessionStore.getState().publishFileRevision(
        currentCasePath,
        activeFilePath,
        editorInstanceId,
      )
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

  async function handleSaveVersion(label: string) {
    const nextContent =
      isEditing && isMarkdownFile && markdownEditMode === "rich"
        ? getLatestRichMarkdown()
        : content
    const shouldPersist = dirty || nextContent !== content

    if (shouldPersist) {
      setSaving(true)
      setError("")

      try {
        if (!currentCasePath || !loadedFingerprintRef.current) {
          throw new Error("缺少文件加载指纹，无法安全保存。")
        }
        loadedFingerprintRef.current = await writeCaseFileIfFingerprint(
          currentCasePath,
          activeFilePath,
          nextContent,
          loadedFingerprintRef.current,
        )
        setContent(nextContent)
        setDirty(false)
        setSaved(true)
        useEditorSessionStore.getState().publishFileRevision(
          currentCasePath,
          activeFilePath,
          editorInstanceId,
        )
        if (savedResetTimerRef.current) {
          window.clearTimeout(savedResetTimerRef.current)
        }
        savedResetTimerRef.current = window.setTimeout(() => {
          setSaved(false)
          savedResetTimerRef.current = null
        }, 2000)
      } catch (saveError) {
        setError(`保存失败：${String(saveError)}`)
        throw saveError
      } finally {
        setSaving(false)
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

  const statusText = isLoadingContent
    ? "加载中..."
    : saving
      ? "保存中..."
      : saved
        ? "已保存"
        : dirty
          ? "未保存"
          : isOversizedMarkdown
            ? "大型文档只读预览"
            : "就绪"

  if (diffState) {
    return <MarkdownDiffViewer {...diffState} onClose={() => setDiffState(null)} />
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col bg-[#FAF9F5]">
      <MarkdownEditorToolbar
        fileName={getFileName(activeFilePath)}
        statusText={statusText}
        statusVariant={saved ? "saved" : dirty && !saving ? "unsaved" : "default"}
        isEditing={isEditing}
        markdownEditMode={markdownEditMode}
        showMarkdownModeToggle={isMarkdownFile && !isOversizedMarkdown}
        allowEditing={!isOversizedMarkdown}
        editToggleAriaLabel="切换编辑模式"
        onViewModeChange={handleViewModeChange}
        onSave={async () => { await handleSave() }}
        saveDisabled={saving || !dirty || isLoadingContent}
        extraActions={
          <>
            {isMarkdownFile ? (
              <PkulawMarkdownActions
                disabled={isLoadingContent || saving || isOversizedMarkdown}
                runningAction={pkulawDocumentAction.runningAction}
                status={pkulawDocumentAction.status}
                onCancel={pkulawDocumentAction.cancel}
                onRun={handlePkulawAction}
                onCaptureSelection={() => {
                  previewSelectionRef.current = readPkulawSelectionWithin(documentContentRef.current)
                }}
              />
            ) : null}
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
          </>
        }
      />

      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <div ref={documentContentRef} className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-[#FAF9F5]">
          <PkulawSelectionActions
            containerRef={documentContentRef}
            enabled={!isEditing && isMarkdownFile && !isLoadingContent && !isOversizedMarkdown}
            disabled={pkulawDocumentAction.runningAction !== null || saving}
            runningAction={pkulawDocumentAction.runningAction}
            onRun={handlePkulawAction}
          />
          {isLoadingContent ? (
            <div className="flex min-h-0 flex-1 items-center justify-center bg-[#FAF9F5] text-sm text-muted-foreground">
              <div className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>正在加载文件...</span>
              </div>
            </div>
          ) : isOversizedMarkdown && markdownComplexity ? (
            // 降级优先于编辑态：超大文档进编辑器会阻塞主线程到整个工作台假死。
            <LargeMarkdownPreview content={content} complexity={markdownComplexity} />
          ) : isEditing ? (
            isMarkdownFile && markdownEditMode === "rich" && !hasMilkdownError ? (
              MilkdownEditorComponent ? (
                <MilkdownEditorComponent
                    key={`${editorInstanceId}:${activeFilePath}`}
                    editorKey={`${editorInstanceId}:${activeFilePath}`}
                  initialValue={content}
                  flatWorkspaceSurface
                  onChange={handleContentChange}
                  onError={setMilkdownRuntimeError}
                  onReady={(handle) => {
                    milkdownHandleRef.current = handle
                  }}
                />
              ) : (
                <div className="flex min-h-0 flex-1 items-center justify-center bg-[#FAF9F5] text-sm text-muted-foreground">
                  <div className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>正在加载编辑器...</span>
                  </div>
                </div>
              )
            ) : (
              <PlainTextEditor
                value={content}
                flatWorkspaceSurface
                onChange={handleContentChange}
                onSave={async () => { await handleSave() }}
                onSelectionChange={(selection) => { plainSelectionRef.current = selection }}
              />
            )
          ) : isOversizedMarkdown && markdownComplexity ? (
            <LargeMarkdownPreview content={content} complexity={markdownComplexity} />
          ) : (
            <div className="min-h-0 flex-1 overflow-auto bg-[#FAF9F5]">
              <FilePreview
                filePath={activeFilePath}
                textContent={content}
                flatWorkspaceSurface
              />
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
