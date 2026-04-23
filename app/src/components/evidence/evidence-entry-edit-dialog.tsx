import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { formatEvidenceReference } from "@/lib/evidence-display"
import type { EvidenceTableEntry } from "@/types/evidence"

interface EvidenceEntryEditDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  entry: EvidenceTableEntry | null
  onSave: (patch: { content: string; filePaths: string[] }) => Promise<void>
}

function splitFilePaths(text: string) {
  return text
    .split(/[\n,，、]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

export function EvidenceEntryEditDialog({
  open,
  onOpenChange,
  entry,
  onSave,
}: EvidenceEntryEditDialogProps) {
  const [content, setContent] = useState("")
  const [filePathsText, setFilePathsText] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (entry) {
      setContent(entry.content)
      setFilePathsText(entry.filePaths.map(formatEvidenceReference).join("\n"))
    }
  }, [entry])

  async function handleSave() {
    setSaving(true)
    try {
      await onSave({ content, filePaths: splitFilePaths(filePathsText) })
      onOpenChange(false)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>编辑条目内容</DialogTitle>
        </DialogHeader>

        <div className="grid gap-4 py-2">
          <div className="space-y-2">
            <Label>内容及证明对象</Label>
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={7}
              className="w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring"
              placeholder="证据主要内容及证明对象"
            />
          </div>

          <div className="space-y-2">
            <Label>文件路径列表</Label>
            <textarea
              value={filePathsText}
              onChange={(e) => setFilePathsText(e.target.value)}
              rows={4}
              className="w-full resize-none rounded-md border border-input bg-background px-3 py-2 font-mono text-xs outline-none focus:ring-1 focus:ring-ring"
              placeholder={"文件名（多个换行输入）\n如：商品房买卖合同.pdf"}
            />
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" onClick={() => void handleSave()} disabled={saving}>
            {saving ? "保存中..." : "保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
