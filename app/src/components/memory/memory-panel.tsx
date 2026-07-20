import { useEffect, useMemo, useState } from "react"
import { Pencil, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { MemoryKindField } from "@/components/memory/memory-kind-field"
import { Tabs, TabsContent, TabsIndicator, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { MEMORY_KIND_DEFINITIONS } from "@/lib/memory-kind"
import { addMemoryItem, deleteMemoryItem, readMemory, updateMemoryItem } from "@/lib/memory-store"
import { useAppStore } from "@/stores/app-store"
import { showToast } from "@/stores/toast-store"
import type { MemoryItem } from "@/types/memory"

type MemoryFilter = "all" | MemoryItem["kind"]

const MEMORY_FILTER_DEFINITIONS: Array<{ key: MemoryFilter; label: string }> = [
  { key: "all", label: "全部" },
  ...MEMORY_KIND_DEFINITIONS.map(({ key, label }) => ({ key, label })),
]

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
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{props.initialValue ? "编辑记忆" : "新增记忆"}</DialogTitle>
          <DialogDescription>这些内容会在后续 AI 对话时自动注入到 system prompt。</DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-4 px-0.5">
          <MemoryKindField kind={kind} onChange={setKind} label="类型" />
          <div className="space-y-2">
            <label className="text-sm font-medium">内容</label>
            <Textarea
              value={content}
              onChange={(event) => setContent(event.target.value)}
              rows={8}
            />
          </div>
        </DialogBody>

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
  const [filter, setFilter] = useState<MemoryFilter>("all")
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

  const visibleItems = useMemo(
    () => items
      .filter((item) => filter === "all" || item.kind === filter)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)),
    [filter, items],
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
    <div className="space-y-3 rounded-xl border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            <h3 className="text-lg font-semibold">案件记忆</h3>
            <Badge variant="muted" size="xs">{items.length} 条</Badge>
          </div>
          <p className="text-xs font-medium text-muted-foreground sm:text-sm">
            会自动作为后续 AI 对话的案件上下文。
          </p>
        </div>
        <Button type="button" size="sm" onClick={() => {
          setEditing(undefined)
          setDialogOpen(true)
        }}>
          <Plus />
          新增
        </Button>
      </div>

      <Tabs
        value={filter}
        onValueChange={(value) => setFilter(value as MemoryFilter)}
        className="gap-3"
      >
        <TabsList
          aria-label="案件记忆类型筛选"
          className="relative max-w-full justify-start gap-[15px]"
        >
          <TabsIndicator className="bg-white dark:bg-white" />
          {MEMORY_FILTER_DEFINITIONS.map((definition) => (
            <TabsTrigger
              key={definition.key}
              value={definition.key}
              className="z-10 flex-none text-xs font-normal data-active:bg-transparent data-active:font-normal group-data-[variant=default]/tabs-list:data-active:shadow-none dark:data-active:bg-transparent dark:data-active:text-[#1f2a24]"
            >
              {definition.label}
            </TabsTrigger>
          ))}
        </TabsList>

        {MEMORY_FILTER_DEFINITIONS.map((filterDefinition) => (
          <TabsContent
            key={filterDefinition.key}
            value={filterDefinition.key}
            className="transition-[opacity,transform] duration-200 ease-out data-starting-style:opacity-0 data-[activation-direction=right]:data-starting-style:translate-x-3 data-[activation-direction=left]:data-starting-style:-translate-x-3 motion-reduce:transition-none motion-reduce:data-starting-style:translate-x-0 motion-reduce:data-starting-style:opacity-100"
          >
            {filter === filterDefinition.key ? (
              <div className="space-y-2">
                {visibleItems.map((item) => {
                  const definition = MEMORY_KIND_DEFINITIONS.find((candidate) => candidate.key === item.kind)
                  return (
                    <article key={item.id} className="flex items-start gap-2 rounded-lg border bg-background px-3 py-2.5">
                      <Badge variant="muted" size="xs" className="mt-0.5 shrink-0">
                        {definition?.label ?? item.kind}
                      </Badge>
                      <div className="line-clamp-3 min-w-0 flex-1 whitespace-pre-wrap break-words text-sm leading-5">
                        {item.content}
                      </div>
                      <div className="flex shrink-0 gap-0.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label="编辑记忆"
                          tooltip="编辑记忆"
                          onClick={() => {
                            setEditing(item)
                            setDialogOpen(true)
                          }}
                        >
                          <Pencil />
                        </Button>
                        <Button
                          type="button"
                          variant="destructive"
                          size="icon-xs"
                          aria-label="删除记忆"
                          tooltip="删除记忆"
                          onClick={() => void handleDelete(item.id)}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </article>
                  )
                })}
                {visibleItems.length === 0 ? (
                  <div className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
                    {filter === "all" ? "暂无案件记忆。" : "当前筛选暂无案件记忆。"}
                  </div>
                ) : null}
              </div>
            ) : null}
          </TabsContent>
        ))}
      </Tabs>

      <MemoryFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        initialValue={editing}
        onSave={handleSave}
      />
    </div>
  )
}
