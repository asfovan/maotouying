import { useEffect, useState } from "react"
import { FileDown, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react"
import { fileExists, saveAssistantContent } from "@/commands/fs"
import { Button } from "@/components/ui/button"
import { EvidenceEditDialog } from "@/components/evidence/evidence-edit-dialog"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import {
  addEvidence,
  deleteEvidence,
  exportEvidenceMarkdown,
  readEvidence,
  updateEvidence,
  type EvidenceDraft,
} from "@/lib/evidence-store"
import { joinPath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { showToast } from "@/stores/toast-store"
import type { Evidence } from "@/types/evidence"

export function EvidencePanel() {
  const currentCase = useAppStore((state) => state.currentCase)
  const dataVersion = useAppStore((state) => state.dataVersion)
  const bumpDataVersion = useAppStore((state) => state.bumpDataVersion)
  const setActiveView = useAppStore((state) => state.setActiveView)
  const setSelectedFile = useAppStore((state) => state.setSelectedFile)
  const [items, setItems] = useState<Evidence[]>([])
  const [invalidPaths, setInvalidPaths] = useState<Record<string, boolean>>({})
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<Evidence | undefined>(undefined)

  useEffect(() => {
    if (!currentCase) {
      setItems([])
      setInvalidPaths({})
      return
    }

    let cancelled = false

    async function load() {
      const nextItems = await readEvidence(currentCase.path)
      if (cancelled) {
        return
      }
      setItems(nextItems)

      const statusEntries = await Promise.all(
        nextItems.map(async (item) => [
          item.id,
          !(await fileExists(joinPath(currentCase.path, item.path))),
        ] as const),
      )
      if (!cancelled) {
        setInvalidPaths(Object.fromEntries(statusEntries))
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [currentCase, dataVersion])

  if (!currentCase) {
    return null
  }

  async function handleSave(value: EvidenceDraft) {
    if (editing) {
      await updateEvidence(currentCase.path, editing.id, value)
      showToast("证据已更新", "success")
    } else {
      await addEvidence(currentCase.path, value)
      showToast("证据已新增", "success")
    }
    bumpDataVersion()
  }

  async function handleDelete(id: string) {
    await deleteEvidence(currentCase.path, id)
    showToast("证据已删除", "success")
    bumpDataVersion()
  }

  async function handleExport() {
    const content = exportEvidenceMarkdown(items)
    const filename = `evidence-export-${new Date().toISOString().slice(0, 10)}.md`
    const savedPath = await saveAssistantContent(currentCase.path, "notes", filename, content)
    showToast(`证据表已导出到 ${savedPath}`, "success")
  }

  return (
    <div className="h-full overflow-y-auto p-8">
      <div className="w-full space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <h2 className="text-3xl font-semibold tracking-tight">证据库</h2>
            <p className="text-sm text-muted-foreground">结构化管理案件证据条目，支持从 AI 技能产出一键沉淀。</p>
          </div>
          <TooltipProvider delay={0}>
            <div className="flex flex-wrap items-center gap-2">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      aria-label="重新加载"
                      onClick={() => bumpDataVersion()}
                    />
                  }
                >
                  <RefreshCw className="h-4 w-4" />
                </TooltipTrigger>
                <TooltipContent>重新加载</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger render={<span className="inline-flex" />}>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    aria-label="导出 Markdown"
                    onClick={() => void handleExport()}
                    disabled={items.length === 0}
                  >
                    <FileDown className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>导出 Markdown</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-sm"
                      aria-label="新增证据"
                      onClick={() => {
                        setEditing(undefined)
                        setDialogOpen(true)
                      }}
                    />
                  }
                >
                  <Plus className="h-4 w-4" />
                </TooltipTrigger>
                <TooltipContent>新增证据</TooltipContent>
              </Tooltip>
            </div>
          </TooltipProvider>
        </div>

        <div className="overflow-x-auto rounded-2xl border bg-card shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-left text-muted-foreground">
              <tr>
                <th className="px-4 py-3">编号</th>
                <th className="px-4 py-3">名称</th>
                <th className="px-4 py-3">类型</th>
                <th className="px-4 py-3">文件路径</th>
                <th className="px-4 py-3">证明内容</th>
                <th className="px-4 py-3 text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-t align-top">
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground">{item.id}</td>
                  <td className="px-4 py-3 font-medium">{item.name}</td>
                  <td className="px-4 py-3">{item.type}</td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedFile(joinPath(currentCase.path, item.path))
                        setActiveView("materials")
                      }}
                      className={`font-mono text-xs hover:underline ${invalidPaths[item.id] ? "text-destructive" : "text-primary"}`}
                    >
                      {item.path}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{item.proves || "未填写"}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setEditing(item)
                          setDialogOpen(true)
                        }}
                      >
                        <Pencil className="mr-1 h-3.5 w-3.5" />
                        编辑
                      </Button>
                      <Button type="button" variant="destructive" size="sm" onClick={() => void handleDelete(item.id)}>
                        <Trash2 className="mr-1 h-3.5 w-3.5" />
                        删除
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-muted-foreground">
                    还没有结构化证据。可先手工新增，或在 AI 助手中运行“生成证据目录”后点击“保存到证据库”。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <EvidenceEditDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        initialValue={editing}
        onSave={handleSave}
      />
    </div>
  )
}
