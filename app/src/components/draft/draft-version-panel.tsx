import { useState, useEffect } from "react"
import { History, Plus, GitCompare, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  listVersions, saveVersion, deleteVersion, readVersion,
  type DraftVersion,
} from "@/lib/draft-versions"
import { showToast } from "@/stores/toast-store"

interface DraftVersionPanelProps {
  filePath: string
  onCompare: (a: string, b: string, va: DraftVersion, vb: DraftVersion) => void
  onClose: () => void
}

export function DraftVersionPanel({ filePath, onCompare, onClose }: DraftVersionPanelProps) {
  const [versions, setVersions] = useState<DraftVersion[]>([])
  const [label, setLabel] = useState("")
  const [saving, setSaving] = useState(false)
  const [selected, setSelected] = useState<string[]>([])

  useEffect(() => {
    listVersions(filePath).then(setVersions).catch(() => setVersions([]))
  }, [filePath])

  async function handleSave() {
    if (!label.trim()) return
    setSaving(true)
    try {
      await saveVersion(filePath, label.trim())
      setLabel("")
      setVersions(await listVersions(filePath))
      showToast(`已存为版本：${label.trim()}`, "success")
    } catch (err) {
      showToast(`保存失败：${err instanceof Error ? err.message : String(err)}`, "error")
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(id: string) {
    await deleteVersion(filePath, id)
    setVersions(await listVersions(filePath))
    setSelected((s) => s.filter((x) => x !== id))
  }

  function toggleSelect(id: string) {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= 2 ? [prev[1], id] : [...prev, id],
    )
  }

  async function handleCompare() {
    if (selected.length !== 2) return
    try {
      const [idA, idB] = selected
      const [contentA, contentB] = await Promise.all([
        readVersion(filePath, idA),
        readVersion(filePath, idB),
      ])
      const vA = versions.find((v) => v.id === idA)!
      const vB = versions.find((v) => v.id === idB)!
      onCompare(contentA, contentB, vA, vB)
    } catch (err) {
      showToast(`加载版本失败：${err instanceof Error ? err.message : String(err)}`, "error")
    }
  }

  return (
    <div className="flex h-full w-72 shrink-0 flex-col border-l bg-background">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-medium">
          <History className="h-4 w-4" />版本历史
        </div>
        <Button variant="ghost" size="icon" className="h-6 w-6 text-base" onClick={onClose}>×</Button>
      </div>

      {/* 存版本 */}
      <div className="space-y-2 border-b p-3">
        <Input
          placeholder="版本名称（如：第三稿）"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void handleSave() }}
          className="h-8 text-xs"
        />
        <Button size="sm" className="h-7 w-full gap-1.5 text-xs" onClick={() => void handleSave()} disabled={!label.trim() || saving}>
          <Plus className="h-3.5 w-3.5" />{saving ? "保存中..." : "存为版本"}
        </Button>
      </div>

      {/* 版本列表 */}
      <div className="flex-1 overflow-auto">
        {versions.length === 0 ? (
          <p className="p-4 text-center text-xs text-muted-foreground">暂无版本记录</p>
        ) : (
          <ul className="divide-y">
            {[...versions].reverse().map((v) => (
              <li
                key={v.id}
                className={`group flex cursor-pointer items-start gap-2 px-3 py-2.5 hover:bg-muted/50 ${selected.includes(v.id) ? "bg-primary/10" : ""}`}
                onClick={() => toggleSelect(v.id)}
              >
                <div className={`mt-0.5 h-3 w-3 shrink-0 rounded-full border-2 ${selected.includes(v.id) ? "border-primary bg-primary" : "border-muted-foreground/40"}`} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium">{v.label}</p>
                  <p className="text-[10px] text-muted-foreground">
                    {v.id} · {new Date(v.createdAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                  </p>
                </div>
                <Button
                  variant="ghost" size="icon"
                  className="h-5 w-5 shrink-0 opacity-0 group-hover:opacity-100"
                  onClick={(e) => { e.stopPropagation(); void handleDelete(v.id) }}
                >
                  <Trash2 className="h-3 w-3 text-destructive" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {selected.length === 2 && (
        <div className="border-t p-3">
          <Button size="sm" className="h-7 w-full gap-1.5 text-xs" onClick={() => void handleCompare()}>
            <GitCompare className="h-3.5 w-3.5" />对比选中的两个版本
          </Button>
        </div>
      )}
    </div>
  )
}
