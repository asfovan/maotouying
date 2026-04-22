import { AlertTriangle, CheckCircle2, FileDown, FilePen, NotebookPen, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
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
  onSaveNote: () => void
  onSaveDraft: () => void
  onExportDocx: () => void
  onRetry: () => void
  savingNote?: boolean
  savingDraft?: boolean
  exportingDocx?: boolean
}

function severityLabel(severity: "high" | "medium" | "low") {
  switch (severity) {
    case "high":
      return "高"
    case "medium":
      return "中"
    case "low":
      return "低"
  }
}

function severityClassName(severity: "high" | "medium" | "low") {
  switch (severity) {
    case "high":
      return "bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300"
    case "medium":
      return "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
    case "low":
      return "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
  }
}

function overallAssessmentLabel(value: "high_risk" | "medium_risk" | "low_risk") {
  switch (value) {
    case "high_risk":
      return "高风险"
    case "medium_risk":
      return "中风险"
    case "low_risk":
      return "低风险"
  }
}

export function ContractReviewResults({
  fileLabel,
  config,
  result,
  reviewedAtLabel,
  onSaveNote,
  onSaveDraft,
  onExportDocx,
  onRetry,
  savingNote = false,
  savingDraft = false,
  exportingDocx = false,
}: ContractReviewResultsProps) {
  const highCount = result.risks.filter((item) => item.severity === "high").length
  const mediumCount = result.risks.filter((item) => item.severity === "medium").length
  const lowCount = result.risks.filter((item) => item.severity === "low").length

  return (
    <div className="h-full overflow-y-auto p-8">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <div className="rounded-2xl border bg-card p-6 shadow-sm">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-2">
              <h1 className="text-3xl font-semibold tracking-tight">合同审查报告</h1>
              <div className="space-y-1 text-sm text-muted-foreground">
                <p>文件：{fileLabel}</p>
                <p>
                  合同类型：{CONTRACT_TYPE_LABELS[config.contractType]} · 代理立场：
                  {CONTRACT_PERSPECTIVE_LABELS[config.perspective]}
                </p>
                <p>审查时间：{reviewedAtLabel}</p>
              </div>
            </div>
            <div className="rounded-2xl bg-primary/10 px-4 py-3 text-sm font-medium text-primary">
              综合评估：{overallAssessmentLabel(result.summary.overall_assessment)}
            </div>
          </div>
        </div>

        <section className="rounded-2xl border bg-card p-6 shadow-sm">
          <div className="mb-4 flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-primary" />
            <h2 className="text-xl font-semibold">合同要素</h2>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-xl bg-muted/40 p-4">
              <div className="text-xs text-muted-foreground">甲方</div>
              <div className="mt-1 font-medium">{result.elements.party_a || "未识别"}</div>
            </div>
            <div className="rounded-xl bg-muted/40 p-4">
              <div className="text-xs text-muted-foreground">乙方</div>
              <div className="mt-1 font-medium">{result.elements.party_b || "未识别"}</div>
            </div>
            <div className="rounded-xl bg-muted/40 p-4">
              <div className="text-xs text-muted-foreground">合同类型</div>
              <div className="mt-1 font-medium">{result.elements.contract_type || "未识别"}</div>
            </div>
            <div className="rounded-xl bg-muted/40 p-4">
              <div className="text-xs text-muted-foreground">合同标的</div>
              <div className="mt-1 font-medium">{result.elements.subject || "未识别"}</div>
            </div>
            <div className="rounded-xl bg-muted/40 p-4">
              <div className="text-xs text-muted-foreground">金额</div>
              <div className="mt-1 font-medium">{result.elements.amount || "未明确"}</div>
            </div>
            <div className="rounded-xl bg-muted/40 p-4">
              <div className="text-xs text-muted-foreground">争议解决 / 管辖</div>
              <div className="mt-1 font-medium">{result.elements.jurisdiction || "未明确"}</div>
            </div>
          </div>

          <div className="mt-4 rounded-xl bg-muted/40 p-4">
            <div className="text-xs text-muted-foreground">期限</div>
            <div className="mt-1 font-medium">
              {result.elements.start_date || "未明确"} 至 {result.elements.end_date || "未明确"}
            </div>
          </div>

          <div className="mt-4 rounded-xl bg-muted/40 p-4">
            <div className="text-xs text-muted-foreground">核心义务</div>
            <ul className="mt-2 space-y-2 text-sm leading-6">
              {result.elements.key_obligations.length > 0 ? (
                result.elements.key_obligations.map((item) => <li key={item}>- {item}</li>)
              ) : (
                <li className="text-muted-foreground">未提取到明确核心义务</li>
              )}
            </ul>
          </div>
        </section>

        <section className="rounded-2xl border bg-card p-6 shadow-sm">
          <div className="mb-4 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-primary" />
              <h2 className="text-xl font-semibold">风险项</h2>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="rounded-full bg-red-100 px-2 py-1 text-red-700 dark:bg-red-950/50 dark:text-red-300">
                高 {highCount}
              </span>
              <span className="rounded-full bg-amber-100 px-2 py-1 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                中 {mediumCount}
              </span>
              <span className="rounded-full bg-emerald-100 px-2 py-1 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                低 {lowCount}
              </span>
            </div>
          </div>

          <div className="space-y-3">
            {result.risks.length > 0 ? (
              result.risks.map((risk, index) => (
                <div key={`${risk.clause_reference}-${index}`} className="rounded-xl border bg-muted/20 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full px-2 py-1 text-xs font-medium ${severityClassName(risk.severity)}`}>
                      {severityLabel(risk.severity)}
                    </span>
                    <span className="font-medium text-foreground">{risk.category || "未分类"}</span>
                    <span className="text-sm text-muted-foreground">{risk.clause_reference || "条款位置未识别"}</span>
                  </div>
                  <p className="mt-3 text-sm leading-6 text-foreground">{risk.description}</p>
                  <div className="mt-3 rounded-xl bg-card px-3 py-3 text-sm text-muted-foreground">
                    建议：{risk.suggestion || "未给出修改建议"}
                  </div>
                </div>
              ))
            ) : (
              <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                未识别到明确风险项
              </div>
            )}
          </div>
        </section>

        <section className="rounded-2xl border bg-card p-6 shadow-sm">
          <h2 className="text-xl font-semibold">综合评估</h2>
          <p className="mt-4 whitespace-pre-wrap text-sm leading-7 text-foreground">
            {result.summary.summary}
          </p>
          <div className="mt-4 rounded-xl bg-muted/40 p-4">
            <div className="text-sm font-medium text-foreground">优先处理事项</div>
            <ol className="mt-2 space-y-2 text-sm leading-6 text-muted-foreground">
              {result.summary.top_priorities.length > 0 ? (
                result.summary.top_priorities.map((item, index) => (
                  <li key={item}>{index + 1}. {item}</li>
                ))
              ) : (
                <li>暂无明确优先事项</li>
              )}
            </ol>
          </div>
        </section>

        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onSaveDraft} disabled={savingDraft}>
            <FilePen className="h-4 w-4" />
            {savingDraft ? "保存中..." : "保存到草稿"}
          </Button>
          <Button type="button" variant="outline" onClick={onSaveNote} disabled={savingNote}>
            <NotebookPen className="h-4 w-4" />
            {savingNote ? "保存中..." : "保存到笔记"}
          </Button>
          <Button type="button" variant="outline" onClick={onExportDocx} disabled={exportingDocx}>
            <FileDown className="h-4 w-4" />
            {exportingDocx ? "导出中..." : "导出 DOCX"}
          </Button>
          <Button type="button" onClick={onRetry}>
            <RotateCcw className="h-4 w-4" />
            重新审查
          </Button>
        </div>
      </div>
    </div>
  )
}
