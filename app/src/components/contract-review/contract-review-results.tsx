import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  FileCheck2,
  FileDown,
  FilePen,
  NotebookPen,
  RotateCcw,
} from "lucide-react"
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
import { cn } from "@/lib/utils"
import {
  CONTRACT_PERSPECTIVE_LABELS,
  CONTRACT_TYPE_LABELS,
  type ContractReviewConfig,
  type ContractReviewResult,
} from "@/lib/contract-review-prompts"

interface ContractReviewResultsProps {
  fileLabel: string
  config: ContractReviewConfig
  result: ContractReviewResult
  reviewedAtLabel: string
  onBack: () => void
  onSaveNote: () => void
  onSaveDraft: () => void
  onExportDocx: () => void
  onRetry: () => void
  retryDisabled?: boolean
  retryDisabledReason?: string
  savingNote?: boolean
  savingDraft?: boolean
  exportingDocx?: boolean
}

type Severity = "high" | "medium" | "low"

const SEVERITY_META: Record<Severity, {
  label: string
  badge: "destructive" | "warning" | "success"
  border: string
}> = {
  high: { label: "高风险", badge: "destructive", border: "border-l-red-500" },
  medium: { label: "中风险", badge: "warning", border: "border-l-amber-500" },
  low: { label: "低风险", badge: "success", border: "border-l-emerald-500" },
}

const OVERALL_META = {
  high_risk: { label: "高风险", badge: "destructive" as const },
  medium_risk: { label: "中风险", badge: "warning" as const },
  low_risk: { label: "低风险", badge: "success" as const },
}

export function ContractReviewResults({
  fileLabel,
  config,
  result,
  reviewedAtLabel,
  onBack,
  onSaveNote,
  onSaveDraft,
  onExportDocx,
  onRetry,
  retryDisabled = false,
  retryDisabledReason,
  savingNote = false,
  savingDraft = false,
  exportingDocx = false,
}: ContractReviewResultsProps) {
  const highCount = result.risks.filter((item) => item.severity === "high").length
  const mediumCount = result.risks.filter((item) => item.severity === "medium").length
  const lowCount = result.risks.filter((item) => item.severity === "low").length
  const overall = OVERALL_META[result.summary.overall_assessment]
  const actionPending = savingNote || savingDraft || exportingDocx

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
              size="icon-lg"
              className="size-10 rounded-2xl bg-[var(--skill-icon-surface)] text-[var(--skill-muted-foreground)] hover:bg-[var(--skill-muted)] hover:text-[var(--skill-foreground)]"
              onClick={onBack}
              tooltip="返回合同审查首页"
              tooltipSide="bottom"
              aria-label="返回合同审查首页"
            >
              <ArrowLeft className="size-4.5" aria-hidden="true" />
            </Button>
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-2">
                <h1 className="shrink-0 text-lg font-semibold tracking-tight">合同审查报告</h1>
                <Badge variant={overall.badge} size="xs">{overall.label}</Badge>
              </div>
              <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--skill-muted-foreground)]">
                <TruncatedTextTooltip
                  text={fileLabel}
                  className="max-w-xl"
                  tooltipClassName="max-w-xl"
                  align="start"
                />
                <span aria-hidden="true">·</span>
                <span>{CONTRACT_TYPE_LABELS[config.contractType]}</span>
                <span aria-hidden="true">·</span>
                <span>{CONTRACT_PERSPECTIVE_LABELS[config.perspective]}</span>
                <span aria-hidden="true">·</span>
                <span>{reviewedAtLabel}</span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 self-end lg:self-auto">
            <DropdownMenu>
              <DropdownMenuTrigger
                type="button"
                disabled={actionPending}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--skill-border)] bg-[var(--skill-card)] px-3 text-xs font-medium text-[var(--skill-foreground)] outline-none transition-colors hover:bg-[var(--skill-muted)] focus-visible:ring-2 focus-visible:ring-[var(--skill-accent)]/35 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {actionPending ? "正在处理..." : "保存与导出"}
                <ChevronDown className="size-3.5" aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuItem className="text-xs" disabled={savingDraft} onClick={onSaveDraft}>
                  <FilePen className="size-4" aria-hidden="true" />
                  保存到草稿
                </DropdownMenuItem>
                <DropdownMenuItem className="text-xs" disabled={savingNote} onClick={onSaveNote}>
                  <NotebookPen className="size-4" aria-hidden="true" />
                  保存到笔记
                </DropdownMenuItem>
                <DropdownMenuItem className="text-xs" disabled={exportingDocx} onClick={onExportDocx}>
                  <FileDown className="size-4" aria-hidden="true" />
                  导出 DOCX
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              type="button"
              onClick={onRetry}
              disabled={retryDisabled}
              tooltip={retryDisabled ? retryDisabledReason : undefined}
              tooltipSide="bottom"
              className="h-8 rounded-full bg-[var(--skill-accent)] px-4 text-xs text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              重新审查
            </Button>
          </div>
        </header>

        <section className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          <ReviewStat label="综合评估" value={overall.label} tone={result.summary.overall_assessment} />
          <ReviewStat label="风险总数" value={`${result.risks.length} 项`} />
          <ReviewStat label="高风险" value={`${highCount} 项`} tone="high_risk" />
          <ReviewStat label="中风险" value={`${mediumCount} 项`} tone="medium_risk" />
          <ReviewStat label="低风险" value={`${lowCount} 项`} tone="low_risk" />
        </section>

        <Tabs defaultValue="summary" className="min-w-0 gap-3">
          <div className="min-w-0 overflow-x-auto border-b border-[var(--skill-border)] pb-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <TabsList className="relative h-8 rounded-full bg-[var(--skill-muted)] p-0.5" aria-label="合同审查结果分类">
              <TabsIndicator className="rounded-full bg-[var(--skill-card)] shadow-[0_1px_3px_rgb(31_38_33_/_10%)]" />
              <ResultTab value="summary">审查结论</ResultTab>
              <ResultTab value="risks">风险项 {result.risks.length}</ResultTab>
              <ResultTab value="elements">合同要素</ResultTab>
            </TabsList>
          </div>

          <TabsContent value="summary" className="min-w-0">
            <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
              <section className="rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] p-4 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] sm:p-5">
                <div className="flex items-center gap-2">
                  <FileCheck2 className="size-4 text-[var(--skill-icon)]" aria-hidden="true" />
                  <h2 className="text-sm font-semibold">综合评估</h2>
                </div>
                <p className="mt-4 whitespace-pre-wrap text-sm leading-7 text-[var(--skill-foreground)]">
                  {result.summary.summary}
                </p>
              </section>

              <section className="rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] p-4 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] sm:p-5">
                <h2 className="text-sm font-semibold">优先处理事项</h2>
                <div className="mt-4 space-y-3">
                  {result.summary.top_priorities.length > 0 ? (
                    result.summary.top_priorities.map((item, index) => (
                      <div key={`${item}-${index}`} className="flex gap-3">
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--skill-accent-soft)] text-[10px] font-semibold text-[var(--skill-accent)]">
                          {index + 1}
                        </span>
                        <p className="pt-0.5 text-xs leading-5 text-[var(--skill-muted-foreground)]">{item}</p>
                      </div>
                    ))
                  ) : (
                    <p className="text-xs text-[var(--skill-muted-foreground)]">暂无明确优先事项</p>
                  )}
                </div>
              </section>
            </div>
          </TabsContent>

          <TabsContent value="risks" className="min-w-0">
            {result.risks.length > 0 ? (
              <div className="space-y-3">
                {result.risks.map((risk, index) => {
                  const severity = SEVERITY_META[risk.severity]
                  return (
                    <article
                      key={`${risk.clause_reference}-${index}`}
                      className={cn(
                        "rounded-[18px] border border-l-[3px] border-[var(--skill-border)] bg-[var(--skill-card)] p-4 shadow-[0_1px_2px_rgb(31_38_33_/_3%)]",
                        severity.border,
                      )}
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <Badge variant={severity.badge} size="xs">{severity.label}</Badge>
                        <h3 className="text-sm font-semibold">{risk.category || "未分类"}</h3>
                        <span className="text-xs text-[var(--skill-muted-foreground)]">
                          {risk.clause_reference || "条款位置未识别"}
                        </span>
                      </div>
                      <div className="mt-3 grid gap-3 lg:grid-cols-2">
                        <RiskText label="风险说明" value={risk.description} />
                        <RiskText label="修改建议" value={risk.suggestion || "未给出修改建议"} highlighted />
                      </div>
                    </article>
                  )
                })}
              </div>
            ) : (
              <div className="flex min-h-48 flex-col items-center justify-center gap-2 rounded-[22px] border border-dashed border-[var(--skill-border-strong)] bg-[var(--skill-card)] p-8 text-center">
                <FileCheck2 className="size-5 text-emerald-600" aria-hidden="true" />
                <p className="text-sm font-medium">未识别到明确风险项</p>
                <p className="text-xs text-[var(--skill-muted-foreground)]">仍建议结合合同原文进行人工复核。</p>
              </div>
            )}
          </TabsContent>

          <TabsContent value="elements" className="min-w-0">
            <section className="rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] p-4 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] sm:p-5">
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                <ElementField label="甲方" value={result.elements.party_a || "未识别"} />
                <ElementField label="乙方" value={result.elements.party_b || "未识别"} />
                <ElementField label="识别合同类型" value={result.elements.contract_type || "未识别"} />
                <ElementField label="合同标的" value={result.elements.subject || "未识别"} />
                <ElementField label="金额" value={result.elements.amount || "未明确"} />
                <ElementField
                  label="合同期限"
                  value={`${result.elements.start_date || "未明确"} 至 ${result.elements.end_date || "未明确"}`}
                />
                <ElementField
                  label="争议解决 / 管辖"
                  value={result.elements.jurisdiction || "未明确"}
                  className="sm:col-span-2 lg:col-span-3"
                />
              </div>

              <div className="mt-4 border-t border-[var(--skill-border)] pt-4">
                <h2 className="text-xs font-semibold">核心义务</h2>
                {result.elements.key_obligations.length > 0 ? (
                  <ul className="mt-3 grid gap-2 lg:grid-cols-2">
                    {result.elements.key_obligations.map((item, index) => (
                      <li key={`${item}-${index}`} className="flex gap-2.5 rounded-xl bg-[var(--skill-muted)] px-3 py-2 text-xs leading-5">
                        <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[var(--skill-accent)]" aria-hidden="true" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-xs text-[var(--skill-muted-foreground)]">未提取到明确核心义务</p>
                )}
              </div>
            </section>
          </TabsContent>
        </Tabs>

        <footer className="flex items-start gap-2 px-1 pb-2 text-[11px] leading-5 text-[var(--skill-muted-foreground)]">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          AI 审查结果用于辅助定位问题，不替代律师对合同原文、交易背景和证据材料的最终判断。
        </footer>
      </div>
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

function ReviewStat({
  label,
  value,
  tone,
}: {
  label: string
  value: string
  tone?: "high_risk" | "medium_risk" | "low_risk"
}) {
  return (
    <div className="min-w-0 rounded-[16px] border border-[var(--skill-border)] bg-[#EEEEEA] px-3.5 py-2.5 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] dark:bg-[var(--skill-muted)]">
      <div className="text-[11px] text-[var(--skill-muted-foreground)]">{label}</div>
      <div className={cn(
        "mt-1 truncate text-sm font-medium tabular-nums",
        tone === "high_risk" && "text-red-700 dark:text-red-300",
        tone === "medium_risk" && "text-amber-700 dark:text-amber-300",
        tone === "low_risk" && "text-emerald-700 dark:text-emerald-300",
      )}>
        {value}
      </div>
    </div>
  )
}

function RiskText({ label, value, highlighted = false }: { label: string; value: string; highlighted?: boolean }) {
  return (
    <div className={cn("rounded-xl px-3 py-2.5", highlighted ? "bg-[var(--skill-accent-soft)]" : "bg-[var(--skill-muted)]")}>
      <div className="text-[10px] font-semibold tracking-wide text-[var(--skill-muted-foreground)]">{label}</div>
      <p className="mt-1 text-xs leading-5">{value}</p>
    </div>
  )
}

function ElementField({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className={cn("min-w-0 rounded-xl bg-[var(--skill-muted)] px-3 py-2.5", className)}>
      <div className="text-[10px] text-[var(--skill-muted-foreground)]">{label}</div>
      <div className="mt-1 break-words text-xs font-medium leading-5">{value}</div>
    </div>
  )
}
