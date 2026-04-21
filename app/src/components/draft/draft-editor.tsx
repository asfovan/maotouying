import { useEffect, useRef, useState, useCallback } from "react"
import { useEditor, EditorContent } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import { Table } from "@tiptap/extension-table"
import { TableRow } from "@tiptap/extension-table-row"
import { TableCell } from "@tiptap/extension-table-cell"
import { TableHeader } from "@tiptap/extension-table-header"
import Link from "@tiptap/extension-link"
import Underline from "@tiptap/extension-underline"
import TextAlign from "@tiptap/extension-text-align"
import { readFile, writeFile } from "@/commands/fs"
import { getFileName } from "@/lib/path-utils"
import { markdownToHtml, htmlToMarkdown } from "@/lib/draft-markdown-bridge"
import { DraftToolbar } from "@/components/draft/draft-toolbar"
import { DraftVersionPanel } from "@/components/draft/draft-version-panel"
import { DraftDiffViewer } from "@/components/draft/draft-diff-viewer"
import type { DraftVersion } from "@/lib/draft-versions"
import { showToast } from "@/stores/toast-store"
import "./draft-editor.css"

interface DraftEditorProps {
  filePath: string
}

export function DraftEditor({ filePath }: DraftEditorProps) {
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [showVersions, setShowVersions] = useState(false)
  const [diffState, setDiffState] = useState<{
    contentA: string
    contentB: string
    versionA: DraftVersion
    versionB: DraftVersion
  } | null>(null)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const editor = useEditor({
    extensions: [
      StarterKit,
      Table.configure({ resizable: true }),
      TableRow,
      TableCell,
      TableHeader,
      Link.configure({ openOnClick: false }),
      Underline,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
    ],
    editorProps: {
      attributes: { class: "draft-editor-content" },
    },
    onUpdate: ({ editor: e }) => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      saveTimerRef.current = setTimeout(() => void saveDraft(e.getHTML()), 1500)
    },
  })

  const saveDraft = useCallback(
    async (html: string) => {
      setSaving(true)
      try {
        await writeFile(filePath, htmlToMarkdown(html))
      } catch (err) {
        showToast(`保存失败：${err instanceof Error ? err.message : String(err)}`, "error")
      } finally {
        setSaving(false)
      }
    },
    [filePath],
  )

  useEffect(() => {
    if (!editor) return
    setLoading(true)
    readFile(filePath)
      .then(async (content) => {
        const html = await markdownToHtml(content)
        editor.commands.setContent(html, false)
      })
      .catch((err) =>
        showToast(`加载失败：${err instanceof Error ? err.message : String(err)}`, "error"),
      )
      .finally(() => setLoading(false))
  }, [filePath, editor])

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        if (editor) void saveDraft(editor.getHTML())
      }
    }
  }, [editor, saveDraft])

  if (diffState) {
    return <DraftDiffViewer {...diffState} onClose={() => setDiffState(null)} />
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center border-b px-4 py-2 text-xs text-muted-foreground">
        <span>{getFileName(filePath)}</span>
        {saving && <span className="ml-2 text-[10px]">保存中...</span>}
      </div>

      {editor && (
        <DraftToolbar
          editor={editor}
          filePath={filePath}
          showVersions={showVersions}
          onToggleVersions={() => setShowVersions((v) => !v)}
        />
      )}

      <div className="flex flex-1 overflow-hidden">
        {loading ? (
          <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
            加载中...
          </div>
        ) : (
          <div className="draft-print-target flex-1 overflow-auto px-8 py-6">
            <div className="mx-auto max-w-[860px]">
              <EditorContent editor={editor} />
            </div>
          </div>
        )}

        {showVersions && (
          <DraftVersionPanel
            filePath={filePath}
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
