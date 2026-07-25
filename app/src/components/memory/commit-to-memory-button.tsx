import { useState } from "react"
import { BookmarkPlus, BrainCircuit, Save, Sparkles } from "lucide-react"
import { ChatMessageActionButton } from "@/components/chat/chat-message-action-button"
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
import { Textarea } from "@/components/ui/textarea"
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
        <DialogContent
          size="lg"
          className="gap-0 overflow-hidden rounded-[22px] bg-[#FAF9F5] p-0 shadow-[0_24px_70px_rgb(37_38_34/18%)] ring-1 ring-[#DDD9D0]"
        >
          <DialogHeader className="border-b border-[#E7E4DB] bg-white/70 px-6 py-5 pr-14">
            <div className="flex items-start gap-3.5">
              <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#E8EFEA] text-[#3F6252]">
                <BrainCircuit className="size-5" aria-hidden="true" />
              </div>
              <div className="min-w-0 space-y-1.5">
                <p className="text-[11px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
                  案件级持久化信息
                </p>
                <DialogTitle className="text-xl leading-6 font-semibold">沉淀为案件记忆</DialogTitle>
                <DialogDescription className="text-xs leading-5">
                  提炼值得长期保留的信息，后续 AI 对话会自动将其作为案件上下文。
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <DialogBody className="space-y-5 px-6 py-5">
            <section className="rounded-[16px] border border-[#E2DED5] bg-white p-4 shadow-[0_2px_10px_rgb(37_38_34/4%)]">
              <MemoryKindField kind={kind} onChange={setKind} />
            </section>

            <section className="space-y-3">
              <div className="flex items-end justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">记忆内容</h3>
                  <p className="mt-1 text-xs text-muted-foreground">建议保留事实、策略、偏好或可复用结论。</p>
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {value.trim().length.toLocaleString("zh-CN")} 字符
                </span>
              </div>
              <Textarea
                value={value}
                onChange={(event) => setValue(event.target.value)}
                rows={8}
                className="min-h-48 resize-none rounded-[16px] border-[#DEDAD1] bg-white p-4 leading-7 shadow-[0_2px_10px_rgb(37_38_34/4%)]"
              />
            </section>

            <div className="flex items-start gap-2.5 rounded-xl bg-[#EEEEEA] px-3.5 py-3 text-xs leading-5 text-muted-foreground">
              <Sparkles className="mt-0.5 size-4 shrink-0 text-[#6F7667]" aria-hidden="true" />
              <p>保存后将写入当前案件的本地记忆库，可在“案件记忆”中继续编辑或删除。</p>
            </div>
          </DialogBody>

          <DialogFooter className="mx-0 mb-0 rounded-none border-[#E2DED5] bg-[#F6F4EF] px-6 py-4">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button
              type="button"
              onClick={() => void handleSave()}
              disabled={!value.trim()}
              className="min-w-28 bg-[#566B5F] text-white hover:bg-[#495B51]"
            >
              <Save className="size-4" aria-hidden="true" />
              保存记忆
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
