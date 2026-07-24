import { useEffect, useState } from "react"
import { Check, GitCompare, History, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { deleteVersion, listVersions, readVersion, type SavedVersion } from "@/lib/draft-versions"
import { showErrorToast } from "@/stores/toast-store"

interface MarkdownVersionPanelProps {
  filePath: string
  refreshKey?: number
  onCompare: (a: string, b: string, va: SavedVersion, vb: SavedVersion) => void
  onClose: () => void
}

export function MarkdownVersionPanel({
  filePath,
  refreshKey = 0,
  onCompare,
  onClose,
}: MarkdownVersionPanelProps) {
  const [versions, setVersions] = useState<SavedVersion[]>([])
  const [selected, setSelected] = useState<string[]>([])

  useEffect(() => {
    setSelected([])
    listVersions(filePath).then(setVersions).catch(() => setVersions([]))
  }, [filePath, refreshKey])

  async function handleDelete(id: string) {
    try {
      await deleteVersion(filePath, id)
      setVersions(await listVersions(filePath))
      setSelected((current) => current.filter((value) => value !== id))
    } catch (err) {
      showErrorToast(err, { operation: "删除版本" })
    }
  }

  function toggleSelect(id: string) {
    setSelected((current) =>
      current.includes(id)
        ? current.filter((value) => value !== id)
        : current.length >= 2
          ? [current[1], id]
          : [...current, id],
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
      const versionA = versions.find((version) => version.id === idA)
      const versionB = versions.find((version) => version.id === idB)

      if (!versionA || !versionB) {
        throw new Error("未找到要对比的版本")
      }

      onCompare(contentA, contentB, versionA, versionB)
    } catch (err) {
      showErrorToast(err, { operation: "加载版本" })
    }
  }

  return (
    <div className="flex h-full w-72 max-w-full min-w-0 flex-col border-l bg-background">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-medium">
          <History className="h-4 w-4" />
          版本历史
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6 text-base"
          onClick={onClose}
          tooltip="关闭版本历史"
        >
          ×
        </Button>
      </div>

      <div className="flex-1 overflow-auto">
        {versions.length === 0 ? (
          <p className="p-4 text-center text-xs text-muted-foreground">暂无版本记录</p>
        ) : (
          <ul className="divide-y">
            {[...versions].reverse().map((version) => (
              <li
                key={version.id}
                className={`group flex min-w-0 cursor-pointer items-start gap-2 overflow-hidden px-3 py-2.5 hover:bg-surface-hover ${
                  selected.includes(version.id) ? "bg-muted" : ""
                }`}
                onClick={() => toggleSelect(version.id)}
              >
                <span
                  aria-hidden="true"
                  className={`mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-[4px] border ${
                    selected.includes(version.id)
                      ? "border-emphasis bg-emphasis text-background"
                      : "border-muted-foreground/60 bg-background"
                  }`}
                >
                  {selected.includes(version.id) ? (
                    <Check className="size-2.5 stroke-[2.5]" />
                  ) : null}
                </span>
                <div className="min-w-0 flex-1 overflow-hidden">
                  <p className="truncate text-xs font-medium">{version.label}</p>
                  <p className="truncate text-[10px] text-muted-foreground">
                    {version.id} ·{" "}
                    {new Date(version.createdAt).toLocaleString("zh-CN", {
                      month: "numeric",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-5 w-5 shrink-0 opacity-0 group-hover:opacity-100"
                  tooltip="删除版本"
                  onClick={(event) => {
                    event.stopPropagation()
                    void handleDelete(version.id)
                  }}
                >
                  <Trash2 className="h-3 w-3 text-destructive" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {selected.length === 2 ? (
        <div className="border-t p-3">
          <Button size="sm" className="h-7 w-full gap-1.5 text-xs" onClick={() => void handleCompare()}>
            <GitCompare className="h-3.5 w-3.5" />
            对比选中的两个版本
          </Button>
        </div>
      ) : null}
    </div>
  )
}
