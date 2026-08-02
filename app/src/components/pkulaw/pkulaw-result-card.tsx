import { Copy, ExternalLink, FilePenLine, NotebookPen } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { openExternalUrl } from "@/lib/open-external-url"
import type { PkulawResultItem } from "@/lib/pkulaw-mcp-types"
import { showErrorToast, showToast } from "@/stores/toast-store"

const FULL_WIDTH_CASE_FIELDS = new Set([
  "controversialfocus",
  "identified",
  "ascertain",
  "criminalpunish",
  "defenseviewpoin",
  "defenseviewpoint",
  "article",
  "refereeresult",
])

function isFullWidthCaseField(label: string) {
  return FULL_WIDTH_CASE_FIELDS.has(label.toLocaleLowerCase("zh-CN").replace(/[\s_-]+/g, ""))
}

function copyTextForItem(item: PkulawResultItem) {
  return [
    item.title,
    item.subtitle,
    ...(item.metadata?.map(({ label, value }) => `${label}：${value}`) ?? []),
    item.excerpt,
    item.content,
    item.sourceUrl,
  ].filter(Boolean).join("\n")
}

export function PkulawResultCard({
  item,
  onSaveDraft,
  onSaveNote,
  saveDisabled = false,
}: {
  item: PkulawResultItem
  onSaveDraft?: () => void
  onSaveNote?: () => void
  saveDisabled?: boolean
}) {
  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(copyTextForItem(item))
      showToast("已复制检索结果", "success")
    } catch (error) {
      showErrorToast(error, { operation: "复制检索结果" })
    }
  }

  return (
    <div className="border-b border-[var(--skill-border)] py-0.5 last:border-b-0">
      <article className="group rounded-xl px-2 py-3 transition-colors hover:bg-[var(--skill-muted)] focus-within:bg-[var(--skill-muted)] sm:px-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            {item.sourceUrl ? (
              <a
                href={item.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex max-w-full items-start gap-1.5 text-left text-sm font-semibold leading-6 text-[var(--skill-foreground)] hover:underline"
                onClick={(event) => {
                  event.preventDefault()
                  void openExternalUrl(item.sourceUrl!)
                }}
                aria-label={`打开北大法宝原文：${item.title}`}
              >
                <span className="min-w-0 break-words">{item.title}</span>
                <ExternalLink className="mt-1.5 size-3 shrink-0 text-[var(--skill-muted-foreground)]" />
              </a>
            ) : (
              <h3 className="text-sm font-semibold leading-6 text-[var(--skill-foreground)]">
                {item.title}
              </h3>
            )}
            {item.subtitle ? (
              <p className="mt-0.5 font-mono text-xs text-[var(--skill-muted-foreground)]">
                {item.subtitle}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="size-7"
              onClick={() => void handleCopy()}
              tooltip="复制"
              aria-label="复制检索结果"
            >
              <Copy className="size-3.5" />
            </Button>
            {onSaveDraft ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-7"
                disabled={saveDisabled}
                onClick={onSaveDraft}
                tooltip={saveDisabled ? "请先打开案件" : "保存到草稿"}
                aria-label="保存检索结果到草稿"
              >
                <FilePenLine className="size-3.5" />
              </Button>
            ) : null}
            {onSaveNote ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-7"
                disabled={saveDisabled}
                onClick={onSaveNote}
                tooltip={saveDisabled ? "请先打开案件" : "保存到笔记"}
                aria-label="保存检索结果到笔记"
              >
                <NotebookPen className="size-3.5" />
              </Button>
            ) : null}
          </div>
        </div>

        {item.badges?.length ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {item.badges.map((badge) => (
              <Badge key={badge} variant="muted" size="xs">{badge}</Badge>
            ))}
          </div>
        ) : null}

        {item.metadata?.length ? (
          <dl className="mt-2.5 grid gap-x-5 gap-y-1.5 text-xs sm:grid-cols-2">
            {item.metadata.map(({ label, value }) => {
              const fullWidth = isFullWidthCaseField(label)
              return (
                <div
                  key={`${label}-${value}`}
                  className={fullWidth ? "flex min-w-0 gap-2 sm:col-span-2" : "flex min-w-0 gap-2"}
                >
                  <dt className="shrink-0 text-[var(--skill-muted-foreground)]">{label}</dt>
                  <dd className={fullWidth
                    ? "line-clamp-4 min-w-0 whitespace-pre-wrap break-words leading-5 text-[var(--skill-foreground)]"
                    : "min-w-0 break-words text-[var(--skill-foreground)]"}
                  >
                    {value}
                  </dd>
                </div>
              )
            })}
          </dl>
        ) : null}

        {item.excerpt ? (
          <p className="mt-2.5 whitespace-pre-wrap text-xs leading-5 text-[var(--skill-muted-foreground)]">
            {item.excerpt}
          </p>
        ) : null}
        {item.content ? (
          <div className="mt-2.5 whitespace-pre-wrap text-xs leading-6 text-[var(--skill-foreground)]">
            {item.content}
          </div>
        ) : null}
      </article>
    </div>
  )
}
