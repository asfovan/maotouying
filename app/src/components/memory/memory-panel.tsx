import { useEffect, useMemo, useState } from "react"
import { Pencil, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { MemoryKindField } from "@/components/memory/memory-kind-field"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Textarea } from "@/components/ui/textarea"
import { MEMORY_KIND_DEFINITIONS } from "@/lib/memory-kind"
import { addMemoryItem, deleteMemoryItem, readMemory, updateMemoryItem } from "@/lib/memory-store"
import { useAppStore } from "@/stores/app-store"
import { showToast } from "@/stores/toast-store"
import type { MemoryItem } from "@/types/memory"

function MemoryFormDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialValue?: MemoryItem
  onSave: (value: Omit<MemoryItem, "id" | "createdAt" | "updatedAt">) => Promise<void> | void
}) {
  const [kind, setKind] = useState<MemoryItem["kind"]>("summary")
  const [content, setContent] = useState("")

  useEffect(() => {
    if (!props.open) {
      return
    }

    setKind(props.initialValue?.kind ?? "summary")
    setContent(props.initialValue?.content ?? "")
  }, [props.initialValue, props.open])

  async function handleSave() {
    await props.onSave({
      kind,
      content,
      relatedPaths: props.initialValue?.relatedPaths,
    })
    props.onOpenChange(false)
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{props.initialValue ? "编辑记忆" : "新增记忆"}</DialogTitle>
          <DialogDescription>这些内容会在后续 AI 对话时自动注入到 system prompt。</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <MemoryKindField kind={kind} onChange={setKind} label="类型" />
          <div className="space-y-2">
            <label className="text-sm font-medium">内容</label>
            <Textarea
              value={content}
              onChange={(event) => setContent(event.target.value)}
              rows={8}
            />
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" onClick={() => void handleSave()} disabled={!content.trim()}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function MemoryPanel() {
  const currentCase = useAppStore((state) => state.currentCase)
  const dataVersion = useAppStore((state) => state.dataVersion)
  const bumpDataVersion = useAppStore((state) => state.bumpDataVersion)
  const [items, setItems] = useState<MemoryItem[]>([])
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<MemoryItem | undefined>(undefined)

  useEffect(() => {
    let cancelled = false

    if (!currentCase) {
      setItems([])
      return () => {
        cancelled = true
      }
    }

    const casePath = currentCase.path
    void readMemory(casePath).then((memory) => {
      if (!cancelled && useAppStore.getState().currentCase?.path === casePath) {
        setItems(memory.items)
      }
    })

    return () => {
      cancelled = true
    }
  }, [currentCase, dataVersion])

  const grouped = useMemo(
    () =>
      Object.fromEntries(
        MEMORY_KIND_DEFINITIONS.map((definition) => [
          definition.key,
          items.filter((item) => item.kind === definition.key),
        ]),
      ) as Record<MemoryItem["kind"], MemoryItem[]>,
    [items],
  )

  if (!currentCase) {
    return null
  }

  const casePath = currentCase.path

  async function handleSave(value: Omit<MemoryItem, "id" | "createdAt" | "updatedAt">) {
    if (editing) {
      await updateMemoryItem(casePath, editing.id, value)
      showToast("案件记忆已更新", "success")
    } else {
      await addMemoryItem(casePath, value)
      showToast("案件记忆已新增", "success")
    }
    bumpDataVersion()
  }

  async function handleDelete(id: string) {
    await deleteMemoryItem(casePath, id)
    showToast("案件记忆已删除", "success")
    bumpDataVersion()
  }

  return (
    <div className="space-y-4 rounded-2xl border bg-card p-6 shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-2">
          <h3 className="text-2xl font-semibold">案件记忆</h3>
          <p className="text-sm text-muted-foreground">律师可将阶段结论、关键决策和待跟进事项沉淀到长期上下文。</p>
        </div>
        <Button type="button" onClick={() => {
          setEditing(undefined)
          setDialogOpen(true)
        }}>
          <Plus className="mr-2 h-4 w-4" />
          新增
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {MEMORY_KIND_DEFINITIONS.map((definition) => (
          <section key={definition.key} className="flex min-h-0 flex-col rounded-xl border p-4">
            <h4 className="font-semibold">{definition.label}</h4>
            <ScrollArea className="mt-3 max-h-[22rem] pr-3">
              <div className="space-y-3">
                {grouped[definition.key].map((item) => (
                  <article key={item.id} className="rounded-lg bg-muted/40 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="whitespace-pre-wrap text-sm">{item.content}</div>
                      <div className="flex gap-2">
                        <Button type="button" variant="outline" size="sm" onClick={() => {
                          setEditing(item)
                          setDialogOpen(true)
                        }}>
                          <Pencil className="mr-1 h-3.5 w-3.5" />
                          编辑
                        </Button>
                        <Button type="button" variant="destructive" size="sm" onClick={() => void handleDelete(item.id)}>
                          <Trash2 className="mr-1 h-3.5 w-3.5" />
                          删除
                        </Button>
                      </div>
                    </div>
                  </article>
                ))}
                {grouped[definition.key].length === 0 && (
                  <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                    当前分组暂无内容。
                  </div>
                )}
              </div>
            </ScrollArea>
          </section>
        ))}
      </div>

      <MemoryFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        initialValue={editing}
        onSave={handleSave}
      />
    </div>
  )
}
