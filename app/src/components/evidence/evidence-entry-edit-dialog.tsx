import { useEffect, useState } from "react"
import {
  getEntryEffectivePageNumbers,
  resolveManualPageNumbersInput,
} from "@/lib/evidence-page-numbers"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import type { EvidenceTableEntry } from "@/types/evidence"

interface EvidenceEntryEditDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  entry: EvidenceTableEntry | null
  onSave: (patch: { content: string; manualPageNumbers: string | undefined }) => Promise<void>
}

export function EvidenceEntryEditDialog({
  open,
  onOpenChange,
  entry,
  onSave,
}: EvidenceEntryEditDialogProps) {
  const [content, setContent] = useState("")
  const [pageNumbers, setPageNumbers] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (entry) {
      setContent(entry.content)
      setPageNumbers(getEntryEffectivePageNumbers(entry) ?? "")
    }
  }, [entry?.id])

  async function handleSave() {
    if (!entry) {
      return
    }

    setSaving(true)
    try {
      await onSave({
        content,
        manualPageNumbers: resolveManualPageNumbersInput(pageNumbers, entry.pageNumbers),
      })
      onOpenChange(false)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>编辑内容和页码</DialogTitle>
        </DialogHeader>

        <div className="grid gap-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="evidence-entry-page-numbers">页码</Label>
            <input
              id="evidence-entry-page-numbers"
              value={pageNumbers}
              onChange={(e) => setPageNumbers(e.target.value)}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring"
              placeholder="如 16 或 16-27"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="evidence-entry-content">内容及证明对象</Label>
            <textarea
              id="evidence-entry-content"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={7}
              className="w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring"
              placeholder="证据主要内容及证明对象"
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
