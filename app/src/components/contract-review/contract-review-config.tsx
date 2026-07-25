import { FileSearch, ListChecks } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import { cn } from "@/lib/utils"
import {
  CONTRACT_FOCUS_LABELS,
  CONTRACT_FOCUS_OPTIONS,
  CONTRACT_PERSPECTIVE_LABELS,
  CONTRACT_PERSPECTIVE_OPTIONS,
  CONTRACT_TYPE_LABELS,
  CONTRACT_TYPE_OPTIONS,
  type ContractFocusArea,
  type ContractPerspective,
  type ContractReviewConfig,
  type ContractType,
} from "@/lib/contract-review-prompts"
import { getFileName } from "@/lib/path-utils"

interface ContractReviewConfigProps {
  filePath: string
  value: ContractReviewConfig
  onChange: (nextValue: ContractReviewConfig) => void
  onStart: () => void
  disabled?: boolean
  disabledReason?: string
}

const REVIEW_STEPS = [
  ["01", "提取合同要素", "主体、标的、金额与期限"],
  ["02", "扫描风险条款", "结合代理立场与关注重点"],
  ["03", "生成综合评估", "汇总风险等级与处理顺序"],
] as const

export function ContractReviewConfig({
  filePath,
  value,
  onChange,
  onStart,
  disabled = false,
  disabledReason,
}: ContractReviewConfigProps) {
  function toggleFocusArea(focusArea: ContractFocusArea) {
    const nextFocusAreas = value.focusAreas.includes(focusArea)
      ? value.focusAreas.filter((item) => item !== focusArea)
      : [...value.focusAreas, focusArea]
    onChange({ ...value, focusAreas: nextFocusAreas })
  }

  return (
    <ScrollArea
      fadeEdges
      className="skills-reference-surface h-full min-h-0 bg-[var(--skill-canvas)] text-[var(--skill-foreground)] [--scroll-fade-color:var(--skill-canvas)]"
    >
      <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-4 px-4 py-4 sm:px-6 lg:px-8">
        <header className="flex min-w-0 flex-col gap-3 border-b border-[var(--skill-border)] pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--skill-icon-surface)] text-[var(--skill-icon)]">
              <FileSearch className="size-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-semibold tracking-tight">合同审查</h1>
                <Badge variant="muted" size="xs">配置中</Badge>
              </div>
              <TruncatedTextTooltip
                text={getFileName(filePath)}
                tooltipText={filePath}
                className="mt-0.5 block max-w-2xl text-xs text-[var(--skill-muted-foreground)]"
                tooltipClassName="max-w-xl"
                align="start"
              />
            </div>
          </div>
          <Button
            type="button"
            onClick={onStart}
            disabled={disabled}
            tooltip={disabled ? disabledReason : undefined}
            tooltipSide="bottom"
            className="h-8 shrink-0 rounded-full bg-[var(--skill-accent)] px-4 text-xs text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
          >
            <FileSearch className="size-3.5" aria-hidden="true" />
            开始审查
          </Button>
        </header>

        <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
          <section className="min-w-0 py-1">
            <SectionHeading
              step="STEP 1"
              title="确认审查场景"
              description="合同类型用于匹配常见条款结构，代理立场会影响风险判断和修改建议。"
            />

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <ConfigField label="合同类型" hint="选择最接近的交易场景">
                <Select
                  value={value.contractType}
                  onValueChange={(nextValue) => onChange({ ...value, contractType: nextValue as ContractType })}
                  disabled={disabled}
                >
                  <SelectTrigger
                    className="h-9 w-full rounded-xl border-[var(--skill-border)] bg-[var(--skill-canvas)] shadow-none"
                    aria-label="合同类型"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CONTRACT_TYPE_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </ConfigField>

              <ConfigField label="代理立场" hint="建议将优先保护所选一方">
                <Select
                  value={value.perspective}
                  onValueChange={(nextValue) => onChange({ ...value, perspective: nextValue as ContractPerspective })}
                  disabled={disabled}
                >
                  <SelectTrigger
                    className="h-9 w-full rounded-xl border-[var(--skill-border)] bg-[var(--skill-canvas)] shadow-none"
                    aria-label="代理立场"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CONTRACT_PERSPECTIVE_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </ConfigField>
            </div>

            <div className="my-5 border-t border-[var(--skill-border)]" />

            <div className="flex min-w-0 items-start justify-between gap-3">
              <SectionHeading
                step="STEP 2"
                title="选择重点关注"
                description="可多选；未选择时仍会执行完整风险扫描。"
              />
              <Badge variant="muted" size="sm" className="shrink-0">
                已选 {value.focusAreas.length}
              </Badge>
            </div>

            <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {CONTRACT_FOCUS_OPTIONS.map((option) => {
                const checked = value.focusAreas.includes(option.value)
                return (
                  <label
                    key={option.value}
                    className={cn(
                      "flex min-h-10 cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-xs transition-[border-color,background-color]",
                      checked
                        ? "border-[var(--skill-accent)]/35 bg-[var(--skill-accent-soft)] text-[var(--skill-foreground)]"
                        : "border-[var(--skill-border)] bg-[var(--skill-canvas)] hover:border-[var(--skill-border-strong)]",
                      disabled && "cursor-not-allowed opacity-60",
                    )}
                  >
                    <Checkbox
                      checked={checked}
                      disabled={disabled}
                      onCheckedChange={() => toggleFocusArea(option.value)}
                      className="data-checked:border-[var(--skill-accent)] data-checked:bg-[var(--skill-accent)] data-checked:text-[var(--skill-accent-foreground)] dark:data-checked:bg-[var(--skill-accent)]"
                      aria-label={`关注${option.label}`}
                    />
                    <span>{option.label}</span>
                  </label>
                )
              })}
            </div>
          </section>

          <aside className="min-w-0 rounded-[22px] border border-[var(--skill-border)] bg-[var(--skill-card)] p-4 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] sm:p-5">
            <div className="flex items-center gap-2">
              <ListChecks className="size-4 text-[var(--skill-icon)]" aria-hidden="true" />
              <h2 className="text-sm font-semibold">本次审查</h2>
            </div>
            <dl className="mt-4 grid gap-2 rounded-2xl bg-[var(--skill-muted)] p-3 text-xs">
              <SummaryRow label="合同类型" value={CONTRACT_TYPE_LABELS[value.contractType]} />
              <SummaryRow label="代理立场" value={CONTRACT_PERSPECTIVE_LABELS[value.perspective]} />
              <SummaryRow
                label="重点关注"
                value={value.focusAreas.length > 0
                  ? value.focusAreas.map((item) => CONTRACT_FOCUS_LABELS[item]).join("、")
                  : "完整扫描"}
                stacked
              />
            </dl>

            <div className="mt-5 space-y-3">
              {REVIEW_STEPS.map(([index, title, description]) => (
                <div key={index} className="flex gap-3">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[var(--skill-accent-soft)] text-[10px] font-semibold text-[var(--skill-accent)]">
                    {index}
                  </span>
                  <div className="min-w-0 pt-0.5">
                    <p className="text-xs font-medium">{title}</p>
                    <p className="mt-0.5 text-[11px] leading-4 text-[var(--skill-muted-foreground)]">{description}</p>
                  </div>
                </div>
              ))}
            </div>

            <p className="mt-5 border-t border-[var(--skill-border)] pt-3 text-[11px] leading-5 text-[var(--skill-muted-foreground)]">
              审查结果会自动写入当前案件的历史记录，可随时重新打开、保存或导出。
            </p>
          </aside>
        </div>
      </div>
    </ScrollArea>
  )
}

function SectionHeading({
  step,
  title,
  description,
}: {
  step: string
  title: string
  description: string
}) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-semibold tracking-[0.16em] text-[var(--skill-accent)]">{step}</span>
        <h2 className="text-sm font-semibold">{title}</h2>
      </div>
      <p className="mt-1 text-xs leading-5 text-[var(--skill-muted-foreground)]">{description}</p>
    </div>
  )
}

function ConfigField({
  label,
  hint,
  children,
}: {
  label: string
  hint: string
  children: React.ReactNode
}) {
  return (
    <div className="min-w-0 rounded-2xl bg-[var(--skill-muted)] p-3">
      <div className="mb-2 flex min-w-0 items-baseline justify-between gap-2">
        <span className="text-xs font-medium">{label}</span>
        <span className="truncate text-[10px] text-[var(--skill-muted-foreground)]">{hint}</span>
      </div>
      {children}
    </div>
  )
}

function SummaryRow({
  label,
  value,
  stacked = false,
}: {
  label: string
  value: string
  stacked?: boolean
}) {
  return (
    <div className={cn("flex min-w-0 gap-3", stacked ? "flex-col gap-1" : "items-start justify-between")}>
      <dt className="shrink-0 text-[var(--skill-muted-foreground)]">{label}</dt>
      <dd className={cn("min-w-0 text-[var(--skill-foreground)]", !stacked && "text-right")}>{value}</dd>
    </div>
  )
}
