import { useEffect, useMemo, useState } from "react"
import { fileExists, saveAssistantContent } from "@/commands/fs"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { generateDefaultFilename, sanitizeFilename } from "@/lib/file-name"
import { showToast } from "@/stores/toast-store"

interface SaveAssistantMessageDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  content: string
  target: "drafts" | "notes"
  defaultFilename?: string
  defaultTarget?: "drafts" | "notes"
  conversationTitle?: string
  casePath: string
  onSaved?: (savedPath: string) => void
}

const TARGET_LABELS: Record<"drafts" | "notes", string> = {
  drafts: "草稿",
  notes: "笔记",
}

export function SaveAssistantMessageDialog({
  open,
  onOpenChange,
  content,
  target,
  defaultFilename,
  defaultTarget,
  conversationTitle,
  casePath,
  onSaved,
}: SaveAssistantMessageDialogProps) {
  const effectiveTarget = defaultTarget ?? target
  const computedDefaultFilename = useMemo(
    () => defaultFilename ?? generateDefaultFilename(content, conversationTitle, effectiveTarget),
    [content, conversationTitle, defaultFilename, effectiveTarget],
  )
  const [filename, setFilename] = useState(computedDefaultFilename)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    if (open) {
      setFilename(computedDefaultFilename)
      setError("")
      setSaving(false)
    }
  }, [computedDefaultFilename, open, effectiveTarget])

  async function handleSave() {
    if (!content.trim()) {
      setError("消息内容为空，无法保存")
      return
    }

    const sanitized = sanitizeFilename(filename)
    if (!sanitized) {
      setError("请输入有效文件名")
      return
    }

    const destination = `${casePath}/${effectiveTarget}/${sanitized}.md`
    setSaving(true)
    setError("")

    try {
      if (await fileExists(destination)) {
        setError("文件已存在，请修改文件名后再保存")
        return
      }

      const savedPath = await saveAssistantContent(casePath, effectiveTarget, `${sanitized}.md`, content)
      onSaved?.(savedPath)
      showToast(`已保存到 ${effectiveTarget}/${sanitized}.md`, "success")
      onOpenChange(false)
    } catch (saveError) {
      setError(`保存失败：${String(saveError)}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>保存到{TARGET_LABELS[effectiveTarget]}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <div className="text-sm font-medium">文件名</div>
            <div className="flex items-center gap-2">
              <Input
                value={filename}
                onChange={(event) => setFilename(event.target.value)}
                placeholder="输入文件名"
              />
              <span className="text-sm text-muted-foreground">.md</span>
            </div>
          </div>

          <div className="rounded-xl border bg-muted/20 px-3 py-2 text-sm text-muted-foreground">
            保存位置：<span className="font-mono">{casePath}/{effectiveTarget}/</span>
          </div>

          <div className="space-y-2">
            <div className="text-sm font-medium">内容预览</div>
            <div className="max-h-56 overflow-y-auto rounded-xl border bg-muted/20 p-3 text-sm text-muted-foreground">
              <pre className="whitespace-pre-wrap font-sans">
                {content.trim().slice(0, 200) || "无可保存内容"}
              </pre>
            </div>
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            取消
          </Button>
          <Button onClick={handleSave} disabled={saving || !content.trim()}>
            {saving ? "保存中..." : "保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
