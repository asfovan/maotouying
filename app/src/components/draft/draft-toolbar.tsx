import type { Editor } from "@tiptap/react"
import {
  Bold, Italic, Underline, Strikethrough,
  Heading1, Heading2, Heading3,
  List, ListOrdered,
  AlignLeft, AlignCenter, AlignRight,
  Table, Link, History, FileDown, Printer,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { exportToDocx } from "@/lib/draft-export-docx"
import { getFileName } from "@/lib/path-utils"
import { showToast } from "@/stores/toast-store"

interface DraftToolbarProps {
  editor: Editor
  filePath: string
  showVersions?: boolean
  onToggleVersions?: () => void
}

export function DraftToolbar({ editor, filePath, showVersions, onToggleVersions }: DraftToolbarProps) {
  function Btn({
    onClick, active, title, children,
  }: { onClick: () => void; active?: boolean; title: string; children: React.ReactNode }) {
    return (
      <Button variant={active ? "secondary" : "ghost"} size="icon" className="h-7 w-7" title={title} onClick={onClick} type="button">
        {children}
      </Button>
    )
  }

  async function handleExportDocx() {
    try {
      const stem = getFileName(filePath).replace(/\.[^.]+$/, "")
      await exportToDocx(editor.getHTML(), filePath, stem)
      showToast(`已导出 DOCX：${stem}.docx`, "success")
    } catch (err) {
      showToast(`导出失败：${err instanceof Error ? err.message : String(err)}`, "error")
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-0.5 border-b px-3 py-1.5 print:hidden">
      {/* 标题 */}
      <Btn title="一级标题" active={editor.isActive("heading", { level: 1 })} onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}><Heading1 className="h-3.5 w-3.5" /></Btn>
      <Btn title="二级标题" active={editor.isActive("heading", { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}><Heading2 className="h-3.5 w-3.5" /></Btn>
      <Btn title="三级标题" active={editor.isActive("heading", { level: 3 })} onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}><Heading3 className="h-3.5 w-3.5" /></Btn>

      <Separator orientation="vertical" className="mx-1 h-5" />

      {/* 行内格式 */}
      <Btn title="加粗" active={editor.isActive("bold")} onClick={() => editor.chain().focus().toggleBold().run()}><Bold className="h-3.5 w-3.5" /></Btn>
      <Btn title="斜体" active={editor.isActive("italic")} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic className="h-3.5 w-3.5" /></Btn>
      <Btn title="下划线" active={editor.isActive("underline")} onClick={() => editor.chain().focus().toggleUnderline().run()}><Underline className="h-3.5 w-3.5" /></Btn>
      <Btn title="删除线" active={editor.isActive("strike")} onClick={() => editor.chain().focus().toggleStrike().run()}><Strikethrough className="h-3.5 w-3.5" /></Btn>

      <Separator orientation="vertical" className="mx-1 h-5" />

      {/* 列表 */}
      <Btn title="无序列表" active={editor.isActive("bulletList")} onClick={() => editor.chain().focus().toggleBulletList().run()}><List className="h-3.5 w-3.5" /></Btn>
      <Btn title="有序列表" active={editor.isActive("orderedList")} onClick={() => editor.chain().focus().toggleOrderedList().run()}><ListOrdered className="h-3.5 w-3.5" /></Btn>

      <Separator orientation="vertical" className="mx-1 h-5" />

      {/* 对齐 */}
      <Btn title="左对齐" active={editor.isActive({ textAlign: "left" })} onClick={() => editor.chain().focus().setTextAlign("left").run()}><AlignLeft className="h-3.5 w-3.5" /></Btn>
      <Btn title="居中" active={editor.isActive({ textAlign: "center" })} onClick={() => editor.chain().focus().setTextAlign("center").run()}><AlignCenter className="h-3.5 w-3.5" /></Btn>
      <Btn title="右对齐" active={editor.isActive({ textAlign: "right" })} onClick={() => editor.chain().focus().setTextAlign("right").run()}><AlignRight className="h-3.5 w-3.5" /></Btn>

      <Separator orientation="vertical" className="mx-1 h-5" />

      {/* 表格 & 链接 */}
      <Btn title="插入表格" onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}><Table className="h-3.5 w-3.5" /></Btn>
      <Btn
        title="插入链接"
        active={editor.isActive("link")}
        onClick={() => {
          const url = window.prompt("输入链接地址")
          if (url) editor.chain().focus().setLink({ href: url }).run()
          else editor.chain().focus().unsetLink().run()
        }}
      ><Link className="h-3.5 w-3.5" /></Btn>

      <div className="flex-1" />

      {/* 版本历史 */}
      {onToggleVersions && (
        <Button variant={showVersions ? "secondary" : "outline"} size="sm" className="h-7 gap-1.5 px-2.5 text-xs" onClick={onToggleVersions}>
          <History className="h-3.5 w-3.5" />版本历史
        </Button>
      )}

      {/* 导出 */}
      <Button variant="outline" size="sm" className="h-7 gap-1.5 px-2.5 text-xs" onClick={() => void handleExportDocx()}>
        <FileDown className="h-3.5 w-3.5" />导出 DOCX
      </Button>
      <Button variant="outline" size="sm" className="h-7 gap-1.5 px-2.5 text-xs" onClick={() => window.print()}>
        <Printer className="h-3.5 w-3.5" />打印 / PDF
      </Button>
    </div>
  )
}
