import { useEffect, useMemo, useState } from "react"
import { CircleAlert, FilePenLine, NotebookPen, Save } from "lucide-react"
import { fileExists, saveAssistantContent } from "@/commands/fs"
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
import { Input } from "@/components/ui/input"
import { MarkdownContent } from "@/components/markdown/markdown-content"
import { CaseFileLinkContext } from "@/components/markdown/case-file-link-context"
import { generateDefaultFilename, sanitizeFilename } from "@/lib/file-name"
import { getSaveTargetLabel, type SaveTarget } from "@/lib/save-target"
import { showToast } from "@/stores/toast-store"

interface SaveAssistantMessageDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  content: string
  target: SaveTarget
  defaultFilename?: string
  conversationTitle?: string
  casePath: string
  sourceLabel?: string
  onSaved?: (savedPath: string) => void
}

export function SaveAssistantMessageDialog({
  open,
  onOpenChange,
  content,
  target,
  defaultFilename,
  conversationTitle,
  casePath,
  sourceLabel = "本条回复",
  onSaved,
}: SaveAssistantMessageDialogProps) {
  const computedDefaultFilename = useMemo(
    () => defaultFilename ?? generateDefaultFilename(content, conversationTitle, target),
    [content, conversationTitle, defaultFilename, target],
  )
  const [filename, setFilename] = useState(computedDefaultFilename)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const isDraftTarget = target === "drafts"
  const TargetIcon = isDraftTarget ? FilePenLine : NotebookPen
  const targetDescription = isDraftTarget
    ? `将${sourceLabel}保存为可继续编辑和完善的 Markdown 草稿。`
    : `将${sourceLabel}归档到案件笔记，便于后续查阅和引用。`

  useEffect(() => {
    if (open) {
      setFilename(computedDefaultFilename)
      setError("")
      setSaving(false)
    }
  }, [computedDefaultFilename, open, target])

  async function handleSave() {
    if (!content.trim()) {
      setError("消息内容为空，无法保存")
      return
    }

    const sanitized = sanitizeFilename(filename)
    if (!sanitized) {
      setError("请输入有效文件名")
      return
    }

    const destination = `${casePath}/${target}/${sanitized}.md`
    setSaving(true)
    setError("")

    try {
      if (await fileExists(destination)) {
        setError("文件已存在，请修改文件名后再保存")
        return
      }

      const savedPath = await saveAssistantContent(casePath, target, `${sanitized}.md`, content)
      onSaved?.(savedPath)
      showToast(`已保存到 ${target}/${sanitized}.md`, "success")
      onOpenChange(false)
    } catch (saveError) {
      setError(`保存失败：${String(saveError)}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="lg"
        className="gap-0 overflow-hidden rounded-[22px] bg-[#FAF9F5] p-0 shadow-[0_24px_70px_rgb(37_38_34/18%)] ring-1 ring-[#DDD9D0]"
      >
        <DialogHeader className="border-b border-[#E7E4DB] bg-white/70 px-6 py-5 pr-14">
          <div className="flex items-start gap-3.5">
            <div
              className={`flex size-11 shrink-0 items-center justify-center rounded-2xl ${
                isDraftTarget
                  ? "bg-[#E8EFEA] text-[#3F6252]"
                  : "bg-[#F4EDE1] text-[#8A6841]"
              }`}
            >
              <TargetIcon className="size-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 space-y-1.5">
              <p className="text-[11px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
                保存{sourceLabel}
              </p>
              <DialogTitle className="text-xl leading-6 font-semibold">
                保存到{getSaveTargetLabel(target)}
              </DialogTitle>
              <DialogDescription className="text-xs leading-5">
                {targetDescription}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <DialogBody className="space-y-5 px-6 py-5">
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-foreground">文件名称</h3>
                <p className="mt-1 max-w-[32rem] truncate text-xs text-muted-foreground">
                  保存位置：<span className="font-mono">{casePath}/{target}/</span>
                </p>
              </div>
              <span className="rounded-full bg-[#EEEEEA] px-2.5 py-1 font-mono text-[11px] text-muted-foreground">
                Markdown
              </span>
            </div>
            <div className="relative">
              <Input
                value={filename}
                onChange={(event) => setFilename(event.target.value)}
                placeholder="输入文件名"
                className="h-11 rounded-xl border-[#DEDAD1] bg-white pr-14 shadow-[0_2px_8px_rgb(37_38_34/5%)]"
              />
              <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 font-mono text-xs text-muted-foreground">
                .md
              </span>
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-foreground">内容预览</h3>
              <span className="text-xs text-muted-foreground">
                {content.trim().length.toLocaleString("zh-CN")} 字符
              </span>
            </div>
            <div className="max-h-64 overflow-y-auto rounded-[16px] border border-[#E2DED5] bg-white p-4 shadow-[0_2px_10px_rgb(37_38_34/4%)]">
              {content.trim() ? (
                // 这是「即将写入磁盘的内容」预览，不是聊天流；把路径做成可点芯片会误导。
                <CaseFileLinkContext.Provider value={null}>
                  <MarkdownContent content={content.trim().slice(0, 2_000)} />
                </CaseFileLinkContext.Provider>
              ) : (
                <p className="py-8 text-center text-sm text-muted-foreground">无可保存内容</p>
              )}
            </div>
          </section>

          {error ? (
            <div className="flex items-start gap-2 rounded-xl border border-destructive/20 bg-destructive/5 px-3.5 py-3 text-sm text-destructive">
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <p>{error}</p>
            </div>
          ) : null}
        </DialogBody>

        <DialogFooter className="mx-0 mb-0 rounded-none border-[#E2DED5] bg-[#F6F4EF] px-6 py-4">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            取消
          </Button>
          <Button
            onClick={handleSave}
            disabled={saving || !content.trim()}
            className="min-w-24 bg-[#566B5F] text-white hover:bg-[#495B51]"
          >
            <Save className="size-4" aria-hidden="true" />
            {saving ? "保存中..." : "保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
