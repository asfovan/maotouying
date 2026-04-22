import { FileSearch } from "lucide-react"
import { Button } from "@/components/ui/button"
import { getFileName } from "@/lib/path-utils"
import {
  CONTRACT_FOCUS_OPTIONS,
  CONTRACT_PERSPECTIVE_OPTIONS,
  CONTRACT_TYPE_OPTIONS,
  type ContractFocusArea,
  type ContractReviewConfig,
} from "@/lib/contract-review-prompts"

interface ContractReviewConfigProps {
  filePath: string
  value: ContractReviewConfig
  onChange: (nextValue: ContractReviewConfig) => void
  onStart: () => void
  disabled?: boolean
}

export function ContractReviewConfig({
  filePath,
  value,
  onChange,
  onStart,
  disabled = false,
}: ContractReviewConfigProps) {
  function toggleFocusArea(focusArea: ContractFocusArea) {
    const nextFocusAreas = value.focusAreas.includes(focusArea)
      ? value.focusAreas.filter((item) => item !== focusArea)
      : [...value.focusAreas, focusArea]

    onChange({
      ...value,
      focusAreas: nextFocusAreas,
    })
  }

  return (
    <div className="h-full overflow-y-auto p-8">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
        <div className="rounded-2xl border bg-card p-6 shadow-sm">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <FileSearch className="h-6 w-6" />
            </div>
            <div className="space-y-2">
              <h1 className="text-3xl font-semibold tracking-tight">合同审查</h1>
              <p className="text-sm text-muted-foreground">
                选择合同类型、代理立场和重点关注项，然后启动三阶段 AI 审查。
              </p>
              <div className="rounded-xl bg-muted/50 px-3 py-2 text-sm text-foreground">
                当前文件：{getFileName(filePath)}
              </div>
            </div>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-2xl border bg-card p-6 shadow-sm">
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold">合同类型</h2>
                <p className="text-sm text-muted-foreground">帮助模型按场景识别重点条款。</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {CONTRACT_TYPE_OPTIONS.map((option) => (
                  <Button
                    key={option.value}
                    type="button"
                    variant={value.contractType === option.value ? "default" : "outline"}
                    onClick={() => onChange({ ...value, contractType: option.value })}
                    disabled={disabled}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
            </div>
          </section>

          <section className="rounded-2xl border bg-card p-6 shadow-sm">
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold">代理立场</h2>
                <p className="text-sm text-muted-foreground">模型会按你的代理方向偏重识别风险。</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {CONTRACT_PERSPECTIVE_OPTIONS.map((option) => (
                  <Button
                    key={option.value}
                    type="button"
                    variant={value.perspective === option.value ? "default" : "outline"}
                    onClick={() => onChange({ ...value, perspective: option.value })}
                    disabled={disabled}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
            </div>
          </section>
        </div>

        <section className="rounded-2xl border bg-card p-6 shadow-sm">
          <div className="space-y-4">
            <div>
              <h2 className="text-lg font-semibold">重点关注</h2>
              <p className="text-sm text-muted-foreground">可多选，决定风险扫描阶段的重点。</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {CONTRACT_FOCUS_OPTIONS.map((option) => (
                <Button
                  key={option.value}
                  type="button"
                  variant={value.focusAreas.includes(option.value) ? "secondary" : "outline"}
                  onClick={() => toggleFocusArea(option.value)}
                  disabled={disabled}
                >
                  {option.label}
                </Button>
              ))}
            </div>
          </div>
        </section>

        <div className="flex justify-end">
          <Button type="button" size="lg" onClick={onStart} disabled={disabled}>
            <FileSearch className="h-4 w-4" />
            开始审查
          </Button>
        </div>
      </div>
    </div>
  )
}
