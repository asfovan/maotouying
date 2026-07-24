import { useMemo } from "react"
import { RotateCcw, ShieldCheck, SlidersHorizontal } from "lucide-react"
import { Button } from "@/components/ui/button"
import type {
  DocumentDesensitizationConfig,
  DocumentDesensitizationFieldResult,
  DocumentDesensitizationResult,
} from "@/lib/document-desensitization-prompts"
import {
  getConfiguredFieldTitles,
} from "@/lib/document-desensitization-prompts"

const MARKDOWN_PREVIEW_CHAR_LIMIT = 30000

interface DocumentDesensitizationResultsProps {
  fileLabel: string
  organizedSourceLabel: string | null
  outputLabel: string | null
  config: DocumentDesensitizationConfig
  result: DocumentDesensitizationResult
  desensitizedAtLabel: string
  durationMs: number | null
  onOpenOrganizedSource: () => void
  onOpenOutput: () => void
  onBackToConfig: () => void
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
  onOpenOrganizedSource,
  onOpenOutput,
  onBackToConfig,
  onRunAgain,
  runAgainDisabled = false,
  runAgainDisabledReason,
}: DocumentDesensitizationResultsProps) {
  const displayFields = buildDisplayFields(config, result.fields)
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
    <div className="h-full overflow-y-auto p-8">
      <div className="grid w-full gap-6 xl:grid-cols-[22rem_minmax(0,1fr)]">
        <div className="space-y-6 self-start xl:sticky xl:top-8">
          <section className="rounded-2xl border bg-card p-4 shadow-sm">
            <div className="grid gap-2">
              <Button
                type="button"
                variant="outline"
                className="w-full justify-start"
                onClick={onBackToConfig}
              >
                <SlidersHorizontal className="h-4 w-4" />
                字段配置
              </Button>
              <Button
                type="button"
                className="w-full justify-start"
                onClick={onRunAgain}
                disabled={runAgainDisabled}
                tooltip={runAgainDisabled ? runAgainDisabledReason : undefined}
              >
                <RotateCcw className="h-4 w-4" />
                重新脱敏当前文件
              </Button>
            </div>
          </section>

          <section className="rounded-2xl border bg-card p-6 shadow-sm">
            <div className="space-y-4">
              <div className="space-y-2">
                <h1 className="text-3xl font-semibold tracking-tight">脱敏结果</h1>
                <p className="text-sm leading-6 text-muted-foreground">
                  结果已完成字段脱敏；大文件会按分块抽取实体后顺序合并。
                </p>
              </div>
              <div className="divide-y rounded-xl bg-muted/30 px-4">
                <div className="space-y-1 py-3 text-sm">
                  <div className="text-muted-foreground">源文件</div>
                  <div className="truncate font-medium text-foreground" title={fileLabel}>
                    {fileLabel}
                  </div>
                </div>
                {result.organizedSourcePath && organizedSourceLabel ? (
                  <div className="space-y-1 py-3 text-sm">
                    <div className="text-muted-foreground">整理后正文</div>
                    <Button unstyled
                      variant="ghost"
                      type="button"
                      onClick={onOpenOrganizedSource}
                      className="block w-full truncate rounded-md text-left font-medium text-emphasis outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                      tooltip={result.organizedSourcePath}
                    >
                      {organizedSourceLabel}
                    </Button>
                  </div>
                ) : null}
                <div className="space-y-1 py-3 text-sm">
                  <div className="text-muted-foreground">目标文件</div>
                  {result.outputPath && outputLabel ? (
                    <Button unstyled
                      variant="ghost"
                      type="button"
                      onClick={onOpenOutput}
                      className="block w-full truncate rounded-md text-left font-medium text-emphasis outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                      tooltip={result.outputPath}
                    >
                      {outputLabel}
                    </Button>
                  ) : (
                    <div className="text-muted-foreground">未保存</div>
                  )}
                </div>
                <div className="flex items-center justify-between gap-4 py-3 text-sm">
                  <span className="text-muted-foreground">脱敏时间</span>
                  <span className="min-w-0 text-right font-medium text-foreground">
                    {desensitizedAtLabel}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-4 py-3 text-sm">
                  <span className="text-muted-foreground">处理耗时</span>
                  <span className="min-w-0 text-right font-medium tabular-nums text-foreground">
                    {durationMs === null ? "未记录" : formatDuration(durationMs)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-4 py-3 text-sm">
                  <span className="text-muted-foreground">替换总数</span>
                  <span className="font-medium text-foreground">{result.replacementCount}</span>
                </div>
                <div className="flex items-center justify-between gap-4 py-3 text-sm">
                  <span className="text-muted-foreground">统计字段</span>
                  <span className="font-medium text-foreground">{displayFields.length}</span>
                </div>
              </div>
            </div>
          </section>

          <section className="rounded-2xl border bg-card p-6 shadow-sm">
            <div className="mb-4 flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-emphasis" />
              <h2 className="text-xl font-semibold">脱敏统计</h2>
            </div>
            <div className="space-y-3">
              {displayFields.map((field, index) => (
                <div key={`${field.title}-${index}`} className="rounded-xl border bg-muted/20 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-foreground">
                        {field.title || "未命名字段"}
                      </div>
                      {field.notes ? (
                        <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-muted-foreground">
                          {field.notes}
                        </p>
                      ) : null}
                    </div>
                    <div className="shrink-0 rounded-full bg-muted px-2 py-1 text-xs font-medium text-emphasis">
                      {field.count} 处
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>

        <div className="min-w-0 rounded-2xl border bg-card shadow-sm">
          <div className="border-b px-5 py-4">
            <h2 className="text-xl font-semibold">脱敏后的 Markdown</h2>
          </div>
          {preview.truncated ? (
            <div className="border-b bg-muted/40 px-5 py-3 text-sm text-muted-foreground">
              内容已截断，完整结果见目标文件 {outputLabel ?? "脱敏草稿"}。
            </div>
          ) : null}
          <pre className="h-[calc(100vh-9rem)] overflow-auto whitespace-pre-wrap p-5 text-sm leading-7 text-foreground">
            {preview.text}
          </pre>
        </div>
      </div>
    </div>
  )
}
