import { useState } from "react"
import { BookmarkPlus } from "lucide-react"
import { ChatMessageActionButton } from "@/components/chat/chat-message-action-button"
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
import { addMemoryItem } from "@/lib/memory-store"
import { useAppStore } from "@/stores/app-store"
import { showToast } from "@/stores/toast-store"
import type { MemoryItem } from "@/types/memory"

interface CommitToMemoryButtonProps {
  casePath: string
  content: string
}

export function CommitToMemoryButton({ casePath, content }: CommitToMemoryButtonProps) {
  const bumpDataVersion = useAppStore((state) => state.bumpDataVersion)
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<MemoryItem["kind"]>("summary")
  const [value, setValue] = useState(content)

  async function handleSave() {
    await addMemoryItem(casePath, {
      kind,
      content: value.trim(),
    })
    showToast("已沉淀为案件记忆", "success")
    bumpDataVersion()
    setOpen(false)
  }

  return (
    <>
      <ChatMessageActionButton
        icon={BookmarkPlus}
        label="沉淀为记忆"
        onClick={() => setOpen(true)}
      />

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>沉淀为案件记忆</DialogTitle>
            <DialogDescription>将本条 assistant 输出中的关键信息保存为案件级持久化记忆，并按类型归类。</DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <MemoryKindField kind={kind} onChange={setKind} />
            <div className="space-y-2">
              <label className="text-sm font-medium">内容</label>
              <textarea
                value={value}
                onChange={(event) => setValue(event.target.value)}
                rows={10}
                className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none"
              />
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button type="button" onClick={() => void handleSave()} disabled={!value.trim()}>
              保存记忆
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
