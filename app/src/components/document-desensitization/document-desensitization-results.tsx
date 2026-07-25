import { useMemo, useState } from "react"
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ExternalLink,
  FileInput,
  FileText,
  RotateCcw,
  ShieldCheck,
} from "lucide-react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Tabs, TabsContent, TabsIndicator, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import type {
  DocumentDesensitizationConfig,
  DocumentDesensitizationFieldResult,
  DocumentDesensitizationResult,
} from "@/lib/document-desensitization-prompts"
import {
  getActiveCustomDesensitizationFields,
  getConfiguredFieldTitles,
} from "@/lib/document-desensitization-prompts"
import { cn } from "@/lib/utils"

const MARKDOWN_PREVIEW_CHAR_LIMIT = 30000

interface DocumentDesensitizationResultsProps {
  fileLabel: string
  organizedSourceLabel: string | null
  outputLabel: string | null
  config: DocumentDesensitizationConfig
  result: DocumentDesensitizationResult
  desensitizedAtLabel: string
  durationMs: number | null
  onBackToHome: () => void
  onOpenSource: () => void
  onOpenOrganizedSource: () => void
  onOpenOutput: () => void
  onRunAgain: () => void
  runAgainDisabled?: boolean
  runAgainDisabledReason?: string
}

function buildDisplayFields(
  config: DocumentDesensitizationConfig,
  resultFields: DocumentDesensitizationFieldResult[],
) {
  if (resultFields.length > 0) {
    return resultFields
  }

  return getConfiguredFieldTitles(config).map((title) => ({
    title,
    count: 0,
    notes: "未返回该字段的命中统计。",
  }))
}

function formatDuration(ms: number) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes === 0) return `${seconds} 秒`
  return `${minutes} 分 ${seconds} 秒`
}

export function DocumentDesensitizationResults({
  fileLabel,
  organizedSourceLabel,
  outputLabel,
  config,
  result,
  desensitizedAtLabel,
  durationMs,
  onBackToHome,
  onOpenSource,
  onOpenOrganizedSource,
  onOpenOutput,
  onRunAgain,
  runAgainDisabled = false,
  runAgainDisabledReason,
}: DocumentDesensitizationResultsProps) {
  const [replaceConfirmationOpen, setReplaceConfirmationOpen] = useState(false)
  const displayFields = buildDisplayFields(config, result.fields)
  const hitFieldCount = displayFields.filter((field) => field.count > 0).length
  const customFieldCount = getActiveCustomDesensitizationFields(config).length
  const preview = useMemo(() => {
    if (result.redactedMarkdown.length <= MARKDOWN_PREVIEW_CHAR_LIMIT) {
      return {
        text: result.redactedMarkdown,
        truncated: false,
      }
    }

    return {
      text: result.redactedMarkdown.slice(0, MARKDOWN_PREVIEW_CHAR_LIMIT),
      truncated: true,
    }
  }, [result.redactedMarkdown])

  return (
    <ScrollArea
      fadeEdges
      className="skills-reference-surface h-full min-h-0 bg-[var(--skill-canvas)] text-[var(--skill-foreground)] [--scroll-fade-color:var(--skill-canvas)]"
    >
      <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-4 px-4 py-4 sm:px-6 lg:px-8">
        <header className="flex min-w-0 flex-col gap-3 border-b border-[var(--skill-border)] pb-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onBackToHome}
              className="shrink-0 rounded-full text-[var(--skill-muted-foreground)] hover:bg-[var(--skill-muted)] hover:text-[var(--skill-foreground)]"
              tooltip="返回"
              tooltipSide="bottom"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
            </Button>
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-2">
                <h1 className="shrink-0 text-lg font-semibold tracking-tight">文档脱敏结果</h1>
                <Badge variant="success" size="xs">已完成</Badge>
              </div>
              <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--skill-muted-foreground)]">
                <TruncatedTextTooltip
                  text={fileLabel}
                  className="max-w-xl"
                  tooltipClassName="max-w-xl"
                  align="start"
                />
                <span aria-hidden="true">·</span>
                <span>{desensitizedAtLabel}</span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 self-end lg:self-auto">
            <DropdownMenu>
              <DropdownMenuTrigger
                type="button"
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--skill-border)] bg-[var(--skill-card)] px-3 text-xs font-medium text-[var(--skill-foreground)] outline-none transition-colors hover:bg-[var(--skill-muted)] focus-visible:ring-2 focus-visible:ring-[var(--skill-accent)]/35"
              >
                查看文件
                <ChevronDown className="size-3.5" aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem className="text-xs" onClick={onOpenSource}>
                  <FileInput className="size-4" aria-hidden="true" />
                  打开原始文件
                </DropdownMenuItem>
                {organizedSourceLabel ? (
                  <DropdownMenuItem className="text-xs" onClick={onOpenOrganizedSource}>
                    <FileText className="size-4" aria-hidden="true" />
                    打开整理后正文
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              type="button"
              size="sm"
              onClick={() => setReplaceConfirmationOpen(true)}
              disabled={runAgainDisabled}
              tooltip={runAgainDisabled ? runAgainDisabledReason : undefined}
              tooltipSide="bottom"
              className="h-8 rounded-full bg-[var(--skill-accent)] px-4 text-xs text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              重新脱敏
            </Button>
          </div>
        </header>

        <section className="grid grid-cols-2 gap-2 lg:grid-cols-4" aria-label="脱敏结果概览">
          <ResultStat label="替换总数" value={`${result.replacementCount} 处`} emphasized />
          <ResultStat label="命中字段" value={`${hitFieldCount} 个`} />
          <ResultStat label="统计字段" value={`${displayFields.length} 个`} />
          <ResultStat label="处理耗时" value={durationMs === null ? "未记录" : formatDuration(durationMs)} />
        </section>

        <Tabs defaultValue="preview" className="min-w-0 gap-3">
          <div className="min-w-0 overflow-x-auto border-b border-[var(--skill-border)] pb-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <TabsList className="relative h-8 rounded-full bg-[var(--skill-muted)] p-0.5" aria-label="文档脱敏结果分类">
              <TabsIndicator className="rounded-full bg-[var(--skill-card)] shadow-[0_1px_3px_rgb(31_38_33_/_10%)]" />
              <ResultTab value="preview">结果预览</ResultTab>
              <ResultTab value="fields">字段统计 {displayFields.length}</ResultTab>
              <ResultTab value="details">处理说明</ResultTab>
            </TabsList>
          </div>

          <TabsContent value="preview" className="min-w-0">
            <section className="overflow-hidden rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] shadow-[0_1px_2px_rgb(31_38_33_/_3%)]">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--skill-border)] px-4 py-3 sm:px-5">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold">脱敏后的 Markdown</h2>
                  <p className="mt-0.5 text-[11px] text-[var(--skill-muted-foreground)]">
                    页面仅用于快速复核，完整内容已保存到脱敏草稿。
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Badge variant="muted" size="xs" className="tabular-nums">
                    {result.redactedMarkdown.length.toLocaleString("zh-CN")} 字符
                  </Badge>
                  {outputLabel ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={onOpenOutput}
                      className="h-6 rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] px-2 text-[10px] shadow-none"
                    >
                      <ExternalLink className="size-3" aria-hidden="true" />
                      新窗口打开
                    </Button>
                  ) : null}
                </div>
              </div>
              {preview.truncated ? (
                <div className="flex items-start gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-[11px] leading-5 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-300 sm:px-5">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                  预览已截取前 {MARKDOWN_PREVIEW_CHAR_LIMIT.toLocaleString("zh-CN")} 个字符，完整结果请打开脱敏草稿。
                </div>
              ) : null}
              <pre className="max-h-[min(68vh,760px)] min-h-72 overflow-auto whitespace-pre-wrap break-words px-4 py-4 font-sans text-sm leading-7 text-[var(--skill-foreground)] sm:px-5">
                {preview.text}
              </pre>
            </section>
          </TabsContent>

          <TabsContent value="fields" className="min-w-0">
            {displayFields.length > 0 ? (
              <div className="grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {displayFields.map((field, index) => (
                  <article
                    key={`${field.title}-${index}`}
                    className="min-w-0 rounded-[18px] border border-[var(--skill-border)] bg-[var(--skill-card)] p-4 shadow-[0_1px_2px_rgb(31_38_33_/_3%)]"
                  >
                    <div className="flex min-w-0 items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold">{field.title || "未命名字段"}</p>
                        <p className="mt-1 text-[11px] text-[var(--skill-muted-foreground)]">
                          {field.count > 0 ? "已完成替换" : "本次未命中"}
                        </p>
                      </div>
                      <Badge variant={field.count > 0 ? "success" : "muted"} size="sm" className="shrink-0 tabular-nums">
                        {field.count} 处
                      </Badge>
                    </div>
                    {field.notes ? (
                      <p className="mt-3 border-t border-[var(--skill-border)] pt-3 whitespace-pre-wrap text-[11px] leading-5 text-[var(--skill-muted-foreground)]">
                        {field.notes}
                      </p>
                    ) : null}
                  </article>
                ))}
              </div>
            ) : (
              <div className="flex min-h-48 flex-col items-center justify-center rounded-[22px] border border-dashed border-[var(--skill-border-strong)] bg-[var(--skill-card)] p-8 text-center">
                <ShieldCheck className="size-5 text-[var(--skill-accent)]" aria-hidden="true" />
                <p className="mt-2 text-sm font-medium">暂无字段统计</p>
              </div>
            )}
          </TabsContent>

          <TabsContent value="details" className="min-w-0">
            <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
              <section className="rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] p-4 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] sm:p-5">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="size-4 text-[var(--skill-icon)]" aria-hidden="true" />
                  <h2 className="text-sm font-semibold">处理摘要</h2>
                </div>
                <p className="mt-4 whitespace-pre-wrap text-sm leading-7">{result.summary}</p>
              </section>

              <section className="rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] p-4 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] sm:p-5">
                <h2 className="text-sm font-semibold">文件与配置</h2>
                <dl className="mt-4 space-y-3 text-xs">
                  <DetailRow label="原始文件" value={fileLabel} />
                  {organizedSourceLabel ? <DetailRow label="整理后正文" value={organizedSourceLabel} /> : null}
                  <DetailRow label="脱敏草稿" value={outputLabel ?? "未保存"} />
                  <DetailRow label="常用字段" value={`${config.selectedFieldIds.length} 个`} />
                  <DetailRow label="自定义字段" value={`${customFieldCount} 个`} />
                  <DetailRow label="完成时间" value={desensitizedAtLabel} />
                </dl>
              </section>
            </div>
          </TabsContent>
        </Tabs>

        <footer className="flex items-start gap-2 px-1 pb-2 text-[11px] leading-5 text-[var(--skill-muted-foreground)]">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          请在对外发送前人工复核脱敏草稿，重点检查同名主体、简称、图片内容和格式复杂区域。
        </footer>
      </div>

      <AlertDialog open={replaceConfirmationOpen} onOpenChange={setReplaceConfirmationOpen}>
        <AlertDialogContent size="sm" className="skills-reference-surface bg-[var(--skill-card)] text-[var(--skill-foreground)]">
          <AlertDialogHeader>
            <AlertDialogTitle>使用最新全局配置重新脱敏？</AlertDialogTitle>
            <AlertDialogDescription className="text-xs leading-5 text-[var(--skill-muted-foreground)]">
              重新脱敏成功后，将使用本账号最新的全局字段配置覆盖当前历史结果和同一份脱敏草稿；不会新增历史记录。若处理或保存失败，原结果会保留。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="border-[var(--skill-border)] bg-[var(--skill-muted)]">
            <AlertDialogCancel className="rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] px-4 shadow-none">
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              className="rounded-full px-4 shadow-none"
              onClick={() => {
                setReplaceConfirmationOpen(false)
                onRunAgain()
              }}
            >
              确认并覆盖
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ScrollArea>
  )
}

function ResultTab({ value, children }: { value: string; children: React.ReactNode }) {
  return (
    <TabsTrigger
      value={value}
      className="z-10 h-7 flex-none rounded-full px-3 text-xs text-[var(--skill-muted-foreground)] data-active:bg-transparent data-active:text-[var(--skill-foreground)] data-active:shadow-none"
    >
      {children}
    </TabsTrigger>
  )
}

function ResultStat({
  label,
  value,
  emphasized = false,
}: {
  label: string
  value: string
  emphasized?: boolean
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-[16px] border px-3.5 py-2.5 shadow-[0_1px_2px_rgb(31_38_33_/_3%)]",
        emphasized
          ? "border-[var(--skill-accent)]/25 bg-[var(--skill-accent-soft)]"
          : "border-[#E4DDD1] bg-[#F2EEE6] dark:border-[var(--skill-border)] dark:bg-[var(--skill-muted)]",
      )}
    >
      <p className="text-[11px] text-[var(--skill-muted-foreground)]">{label}</p>
      <p className="mt-1 text-sm font-medium tabular-nums">{value}</p>
    </div>
  )
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid min-w-0 grid-cols-[88px_minmax(0,1fr)] gap-3 border-b border-[var(--skill-border)] pb-3 last:border-b-0 last:pb-0">
      <dt className="text-[var(--skill-muted-foreground)]">{label}</dt>
      <dd className="min-w-0 break-words text-right">{value}</dd>
    </div>
  )
}
