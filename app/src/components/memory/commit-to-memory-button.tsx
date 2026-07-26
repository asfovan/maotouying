import { useEffect, useId, useState } from "react"
import { BookmarkPlus, BrainCircuit, Check, FileText, FolderKanban, Globe2, Loader2, Save, ShieldCheck, TriangleAlert } from "lucide-react"
import { ChatMessageActionButton } from "@/components/chat/chat-message-action-button"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { notifyMemoryChanged } from "@/lib/memory-events"
import { invalidateMemoryCache } from "@/lib/memory-runtime"
import { appendMemory } from "@/lib/memory-store"
import { useAppStore } from "@/stores/app-store"
import { useAuthStore } from "@/stores/auth-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import type { MemoryScope, MemoryTarget } from "@/types/memory"

export function CommitToMemoryButton({ casePath, content }: { casePath: string; content: string }) {
  const bumpDataVersion = useAppStore((state) => state.bumpDataVersion)
  const userId = useAuthStore((state) => state.user?.id ?? null)
  const contentFieldId = useId()
  const [open, setOpen] = useState(false)
  const [scope, setScope] = useState<MemoryScope>("case")
  const [value, setValue] = useState(content)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setScope("case")
    setValue(content)
  }, [content, open])

  async function save() {
    const target: MemoryTarget = scope === "global" ? { scope, userId: userId! } : { scope, casePath }
    setSaving(true)
    try {
      const result = await appendMemory(target, value)
      invalidateMemoryCache(scope === "global" ? { scope, userId: userId! } : { scope, casePath })
      await notifyMemoryChanged(scope === "global"
        ? { scope, userId: userId!, revision: result.document.revision }
        : { scope, casePath, revision: result.document.revision })
      bumpDataVersion()
      showToast(scope === "global" ? "已追加到全局记忆" : "已追加到案件记忆", "success")
      setOpen(false)
    } catch (error) {
      showErrorToast(error, { operation: "追加记忆" })
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <ChatMessageActionButton icon={BookmarkPlus} label="沉淀为记忆" onClick={() => setOpen(true)} />
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!saving) setOpen(nextOpen)
        }}
      >
        <DialogContent
          size="lg"
          showCloseButton={!saving}
          className="skills-reference-surface gap-0 overflow-hidden rounded-[22px] bg-[var(--skill-canvas)] p-0 text-[var(--skill-foreground)] shadow-[0_24px_70px_rgb(37_38_34/18%)] ring-1 ring-[var(--skill-border)]"
        >
          <DialogHeader className="border-b border-[var(--skill-border)] bg-[var(--skill-card)] px-5 py-4 pr-14 sm:px-6 sm:py-5">
            <div className="flex items-start gap-3.5">
              <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--skill-accent-soft)] text-[var(--skill-accent)]">
                <BrainCircuit className="size-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <DialogTitle className="text-lg leading-6 font-semibold">沉淀为记忆</DialogTitle>
                  <Badge variant="muted" size="xs">Markdown</Badge>
                </div>
                <DialogDescription className="mt-1.5 max-w-lg text-xs leading-5 text-[var(--skill-muted-foreground)]">
                  将这段内容追加到记忆文件，后续对话可将其作为背景上下文使用。
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <DialogBody className="space-y-5 px-5 py-5 sm:px-6">
            <section className="space-y-3">
              <div>
                <h3 className="text-sm font-semibold">写入位置</h3>
                <p className="mt-1 text-xs leading-5 text-[var(--skill-muted-foreground)]">选择这段内容仅用于当前案件，还是在当前账号下跨案件使用。</p>
              </div>

              <Tabs value={scope} onValueChange={(nextScope) => setScope(nextScope as MemoryScope)} className="gap-0">
                <TabsList className="grid h-auto! w-full grid-cols-1 gap-3 rounded-none bg-transparent p-0 group-data-horizontal/tabs:h-auto! sm:grid-cols-2">
                  <TabsTrigger
                    value="case"
                    className="group h-auto! min-w-0 justify-start rounded-[16px] border border-[var(--skill-border)] bg-transparent p-3.5 text-left shadow-none hover:border-[var(--skill-border-strong)] hover:bg-transparent data-active:border-[var(--skill-border-strong)]! data-active:bg-[var(--skill-muted)]! data-active:shadow-none"
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[var(--skill-muted)] text-[var(--skill-muted-foreground)] group-data-active:bg-[var(--skill-card)] group-data-active:text-[var(--skill-accent)]">
                      <FolderKanban className="size-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 text-sm font-semibold text-[var(--skill-foreground)]">
                        案件记忆
                        <Check className="size-3.5 text-[var(--skill-accent)] opacity-0 transition-opacity group-data-active:opacity-100" aria-hidden="true" />
                      </span>
                      <span className="mt-1 block text-[11px] leading-4 text-[var(--skill-muted-foreground)]">仅绑定当前案件</span>
                    </span>
                  </TabsTrigger>

                  <TabsTrigger
                    value="global"
                    disabled={userId === null}
                    className="group h-auto! min-w-0 justify-start rounded-[16px] border border-[var(--skill-border)] bg-transparent p-3.5 text-left shadow-none hover:border-[var(--skill-border-strong)] hover:bg-transparent data-active:border-[var(--skill-border-strong)]! data-active:bg-[var(--skill-muted)]! data-active:shadow-none"
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[var(--skill-muted)] text-[var(--skill-muted-foreground)] group-data-active:bg-[var(--skill-card)] group-data-active:text-[var(--skill-accent)]">
                      <Globe2 className="size-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 text-sm font-semibold text-[var(--skill-foreground)]">
                        全局记忆
                        <Check className="size-3.5 text-[var(--skill-accent)] opacity-0 transition-opacity group-data-active:opacity-100" aria-hidden="true" />
                      </span>
                      <span className="mt-1 block text-[11px] leading-4 text-[var(--skill-muted-foreground)]">{userId === null ? "登录后可用" : "当前账号下所有案件"}</span>
                    </span>
                  </TabsTrigger>
                </TabsList>
              </Tabs>

            </section>

            <section className="space-y-3">
              <div className="flex items-end justify-between gap-3">
                <p className={scope === "global"
                  ? "flex items-start gap-2 text-xs leading-5 text-amber-800 dark:text-amber-200"
                  : "text-xs leading-5 text-[var(--skill-muted-foreground)]"}
                >
                  {scope === "global" ? <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" /> : null}
                  <span>{scope === "global"
                    ? "全局记忆会影响该账号下所有案件，请只写入稳定、可复用且不依赖单一案件的信息。"
                    : "案件记忆仅服务于当前案件，不会影响其他案件。"}</span>
                </p>
                <span className="shrink-0 text-[11px] tabular-nums text-[var(--skill-muted-foreground)]">{value.length.toLocaleString("zh-CN")} 字符</span>
              </div>

              <div className="overflow-hidden rounded-[16px] border border-[var(--skill-border)] bg-[var(--skill-card)] shadow-[0_2px_10px_rgb(37_38_34/4%)]">
                <div className="flex items-center justify-between gap-3 border-b border-[var(--skill-border)] bg-[var(--skill-muted)]/60 px-3.5 py-2.5 text-[11px] text-[var(--skill-muted-foreground)]">
                  <span className="flex min-w-0 items-center gap-2">
                    <FileText className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">记忆内容</span>
                  </span>
                  <Badge variant="neutral" size="xs" className="shrink-0">待写入</Badge>
                </div>
                <Textarea
                  id={contentFieldId}
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  rows={9}
                  className="min-h-52 resize-y rounded-none border-0 bg-transparent p-4 font-mono text-sm leading-7 shadow-none focus-visible:border-transparent focus-visible:ring-0 dark:bg-transparent"
                  placeholder="整理需要长期保留的背景、判断、待办或工作偏好…"
                  disabled={saving}
                  aria-label="记忆内容"
                />
              </div>
            </section>

            <div className="flex items-start gap-2.5 px-0.5 text-[11px] leading-5 text-[var(--skill-muted-foreground)]">
              <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-[var(--skill-accent)]" aria-hidden="true" />
              <p>记忆只作为背景上下文，不能替代案件材料、证据或引用，也不会改变工具权限与安全规则。</p>
            </div>
          </DialogBody>

          <DialogFooter className="mx-0 mb-0 rounded-none border-[var(--skill-border)] bg-[var(--skill-muted)] px-5 py-3.5 sm:px-6">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] px-4 shadow-none"
              onClick={() => setOpen(false)}
              disabled={saving}
            >
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              className="min-w-32 rounded-full bg-[var(--skill-accent)] px-4 text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
              onClick={() => void save()}
              disabled={!value.trim() || saving || (scope === "global" && userId === null)}
            >
              {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Save aria-hidden="true" />}
              {saving ? "正在写入" : scope === "global" ? "写入全局记忆" : "写入案件记忆"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
