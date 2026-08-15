import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { MarkdownEditorToolbar } from "@/components/editor/markdown-editor-toolbar"

function renderToolbar(allowEditing: boolean) {
  return renderToStaticMarkup(
    <MarkdownEditorToolbar
      fileName="整理稿.md"
      statusText={allowEditing ? "就绪" : "大型文档只读预览"}
      isEditing={false}
      markdownEditMode="rich"
      showMarkdownModeToggle={allowEditing}
      allowEditing={allowEditing}
      onViewModeChange={vi.fn()}
      onSave={vi.fn()}
    />,
  )
}

describe("MarkdownEditorToolbar", () => {
  it("removes every editing entry for oversized read-only documents", () => {
    const html = renderToolbar(false)

    expect(html).toContain("大型文档只读预览")
    expect(html).not.toContain("富文本编辑")
    expect(html).not.toContain("源码编辑")
    expect(html).not.toContain("切换编辑模式")
    expect(html).not.toContain("lucide-save")
  })

  it("keeps the existing rich/source/preview controls for normal markdown", () => {
    const html = renderToolbar(true)

    expect(html).toContain("富文本编辑")
    expect(html).toContain("源码编辑")
    expect(html).toContain("预览")
    expect(html).toContain("lucide-save")
  })
})
