import { useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { parseEvidenceFromMarkdown } from "@/lib/evidence-from-markdown"
import { readEvidence, upsertEvidenceBatch, type EvidenceDraft } from "@/lib/evidence-store"
import { showToast } from "@/stores/toast-store"

interface SaveToEvidenceDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  casePath: string
  markdown: string
  onSaved?: () => void
}

export function SaveToEvidenceDialog({
  open,
  onOpenChange,
  casePath,
  markdown,
  onSaved,
}: SaveToEvidenceDialogProps) {
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const [existingPaths, setExistingPaths] = useState<string[]>([])
  const { evidences, warnings } = useMemo(() => parseEvidenceFromMarkdown(markdown), [markdown])

  useEffect(() => {
    if (!open) {
      return
    }

    setSelectedKeys(evidences.map((item) => item.path ?? "").filter(Boolean))
    void readEvidence(casePath).then((items) => {
      setExistingPaths(items.map((item) => item.path))
    })
  }, [casePath, evidences, open])

  async function handleSave() {
    const candidates = evidences.filter((item) => item.path && selectedKeys.includes(item.path)) as EvidenceDraft[]
    const result = await upsertEvidenceBatch(casePath, candidates)
    showToast(`已写入证据库：${result.saved.length} 条`, "success")
    onSaved?.()
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>保存到证据库</DialogTitle>
          <DialogDescription>勾选需要写入的证据项。已存在相同路径的条目会被覆盖更新。</DialogDescription>
        </DialogHeader>

        {warnings.length > 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {warnings.map((warning) => (
              <p key={warning}>{warning}</p>
            ))}
          </div>
        )}

        <div className="max-h-[50vh] space-y-2 overflow-y-auto pr-1">
          {evidences.map((item, index) => {
            const path = item.path ?? `row-${index}`
            const checked = selectedKeys.includes(path)
            const exists = item.path ? existingPaths.includes(item.path) : false

            return (
              <label key={path} className="flex items-start gap-3 rounded-lg border p-3 text-sm">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(event) => {
                    setSelectedKeys((current) =>
                      event.target.checked
                        ? [...current, path]
                        : current.filter((value) => value !== path),
                    )
                  }}
                  className="mt-1"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-3">
                    <div className="font-medium">{item.name || `未命名证据 ${index + 1}`}</div>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${exists ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"}`}>
                      {exists ? "将覆盖" : "将新增"}
                    </span>
                  </div>
                  <div className="text-muted-foreground">{item.path || "未识别路径"}</div>
                  <div className="text-muted-foreground">{item.proves || "未填写证明内容"}</div>
                </div>
              </label>
            )
          })}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" onClick={() => void handleSave()} disabled={selectedKeys.length === 0}>
            确认写入
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
