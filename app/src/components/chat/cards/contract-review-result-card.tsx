import { useMemo, useState } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  Clipboard,
  ExternalLink,
  FileDown,
  FileText,
  PenLine,
} from "lucide-react"
import { fileExists, listDirectory, writeFile } from "@/commands/fs"
import { Button } from "@/components/ui/button"
import { sanitizeFilename } from "@/lib/file-name"
import { getFileName, getFileStem, joinPath } from "@/lib/path-utils"
import { useChatSend } from "@/lib/use-chat-send"
import type { ContractReviewAnalysisData } from "@/stores/analysis-result-store"
import { useAppStore } from "@/stores/app-store"
import { showErrorToast, showToast } from "@/stores/toast-store"

interface ContractReviewResultCardProps {
  data: ContractReviewAnalysisData
}

type Severity = "high" | "medium" | "low"

const SEVERITIES: Severity[] = ["high", "medium", "low"]

function severityLabel(severity: Severity) {
  switch (severity) {
    case "high":
      return "高"
    case "medium":
      return "中"
    case "low":
      return "低"
  }
}

function severityClassName(severity: Severity) {
  switch (severity) {
    case "high":
      return "bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300"
    case "medium":
      return "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
    case "low":
      return "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
  }
}

function formatDuration(ms: number) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  if (totalSeconds < 60) {
    return `${totalSeconds} 秒`
  }
  return `${Math.floor(totalSeconds / 60)} 分 ${totalSeconds % 60} 秒`
}

function formatReviewedAt(value: number) {
  return new Date(value).toLocaleString("zh-CN")
}

function countRisks(data: ContractReviewAnalysisData) {
  return data.result.riskList.reduce(
    (counts, risk) => ({
      ...counts,
      [risk.severity]: counts[risk.severity] + 1,
    }),
    { high: 0, medium: 0, low: 0 },
  )
}

function buildContractReviewMarkdown(data: ContractReviewAnalysisData) {
  const { result } = data
  return [
    "# 合同审查结果",
    "",
    `- 文件：${result.fileLabel || getFileName(data.sourceFilePath)}`,
    `- 审查时间：${formatReviewedAt(result.reviewedAt)}`,
    `- 审查耗时：${formatDuration(result.durationMs)}`,
    "",
    "## 摘要",
    "",
    result.summary || "未生成摘要。",
    "",
    "## 关键条款",
    "",
    ...(result.keyTerms.length > 0
      ? result.keyTerms.map((term) => `- ${term.label}：${term.value}`)
      : ["- 未提取到关键条款"]),
    "",
    "## 风险清单",
    "",
    ...(result.riskList.length > 0
      ? result.riskList.flatMap((risk, index) => [
          `### ${index + 1}. ${risk.category ?? "未分类"}`,
          "",
          `- 严重程度：${severityLabel(risk.severity)}`,
          `- 条款位置：${risk.clauseRef}`,
          `- 风险描述：${risk.issue}`,
          `- 修改建议：${risk.suggestion ?? "未给出修改建议"}`,
          risk.legalBasis ? `- 法律依据：${risk.legalBasis}` : "",
          risk.excerpt ? `- 原文片段：${risk.excerpt}` : "",
          "",
        ].filter(Boolean))
      : ["- 未识别到明确风险项", ""]),
  ].join("\n")
}

async function resolveUniqueExportPath(casePath: string, sourceFilePath: string, reviewedAt: number) {
  const stem = sanitizeFilename(getFileStem(sourceFilePath)) || "contract"
  const dateStamp = new Date(reviewedAt).toISOString().slice(0, 10).replace(/-/g, "")
  const baseName = `contract-review-${stem}-${dateStamp}`

  for (let index = 0; index < 100; index += 1) {
    const suffix = index === 0 ? "" : `-${index + 1}`
    const candidate = joinPath(casePath, "drafts", `${baseName}${suffix}.md`)
    if (!(await fileExists(candidate))) {
      return candidate
    }
  }

  return joinPath(casePath, "drafts", `${baseName}-${Date.now()}.md`)
}

export function ContractReviewResultCard({ data }: ContractReviewResultCardProps) {
  const currentCase = useAppStore((state) => state.currentCase)
  const openFileTab = useAppStore((state) => state.openFileTab)
  const setFileTree = useAppStore((state) => state.setFileTree)
  const bumpDataVersion = useAppStore((state) => state.bumpDataVersion)
  const { sendMessage } = useChatSend()
  const [copying, setCopying] = useState(false)
  const [exporting, setExporting] = useState(false)
  const counts = useMemo(() => countRisks(data), [data])
  const visibleKeyTerms = data.result.keyTerms.slice(0, 3)

  const openSourceFile = () => {
    openFileTab(data.sourceFilePath)
  }

  const handleCopy = async () => {
    setCopying(true)
    try {
      await navigator.clipboard.writeText(buildContractReviewMarkdown(data))
      showToast("合同审查结果已复制", "success")
    } catch (error) {
      showErrorToast(error, { operation: "复制" })
    } finally {
      setCopying(false)
    }
  }

  const handleExport = async () => {
    if (!currentCase) {
      showToast("请先打开案件后再导出", "error")
      return
    }

    setExporting(true)
    try {
      const exportPath = await resolveUniqueExportPath(
        currentCase.path,
        data.sourceFilePath,
        data.result.reviewedAt,
      )
      await writeFile(exportPath, buildContractReviewMarkdown(data))
      setFileTree(await listDirectory(currentCase.path))
      bumpDataVersion()
      showToast(`合同审查结果已导出：${exportPath}`, "success")
    } catch (error) {
      showErrorToast(error, { operation: "导出" })
    } finally {
      setExporting(false)
    }
  }

  const handleDraftSuggestions = async () => {
    await sendMessage("基于刚才的合同审查结果，帮我起草修改建议。")
  }

  return (
    <div className="rounded-lg border bg-[#EEEEEA] p-3 text-sm shadow-sm dark:bg-muted">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <FileText className="h-4 w-4 text-emphasis" />
            <span className="font-medium text-foreground">合同审查</span>
            {SEVERITIES.map((severity) => (
              <span
                key={severity}
                className={`rounded-md px-2 py-0.5 text-xs font-medium ${severityClassName(severity)}`}
              >
                {severityLabel(severity)} {counts[severity]}
              </span>
            ))}
          </div>
          <Button unstyled
            variant="ghost"
            type="button"
            onClick={openSourceFile}
            className="inline-flex max-w-full items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <span className="truncate">{data.result.fileLabel || getFileName(data.sourceFilePath)}</span>
            <ExternalLink className="h-3 w-3 shrink-0" />
          </Button>
          <div className="text-xs text-muted-foreground">
            {formatReviewedAt(data.result.reviewedAt)} · {formatDuration(data.result.durationMs)}
          </div>
        </div>
      </div>

      <p className="mt-3 whitespace-pre-wrap leading-6 text-foreground">
        {data.result.summary || "未生成摘要。"}
      </p>

      <details className="mt-3 rounded-md border border-[#D6D3CC] bg-transparent p-3" open>
        <summary className="cursor-pointer select-none text-sm font-medium text-foreground">
          关键条款
        </summary>
        <div className="mt-3 grid gap-2 md:grid-cols-3">
          {(visibleKeyTerms.length > 0 ? visibleKeyTerms : data.result.keyTerms).map((term) => (
            <div key={`${term.label}-${term.value}`} className="rounded-md border border-[#E0DDD6] bg-[#FAF9F5] px-3 py-2 dark:bg-background">
              <div className="text-xs text-muted-foreground">{term.label}</div>
              <div className="mt-1 break-words font-medium text-foreground">{term.value}</div>
            </div>
          ))}
          {data.result.keyTerms.length === 0 ? (
            <div className="text-sm text-muted-foreground">未提取到关键条款</div>
          ) : null}
        </div>
      </details>

      <div className="mt-3 space-y-2">
        {SEVERITIES.map((severity) => {
          const risks = data.result.riskList.filter((risk) => risk.severity === severity)
          if (risks.length === 0) {
            return null
          }

          return (
            <details key={severity} className="rounded-md border border-[#D6D3CC] bg-transparent p-3" open={severity !== "low"}>
              <summary className="cursor-pointer select-none text-sm font-medium text-foreground">
                {severityLabel(severity)}风险 {risks.length}
              </summary>
              <div className="mt-3 space-y-2">
                {risks.map((risk, index) => (
                  <div key={`${risk.clauseRef}-${index}`} className="rounded-md border border-[#E0DDD6] bg-[#FAF9F5] p-3 dark:bg-background">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-md px-2 py-0.5 text-xs font-medium ${severityClassName(risk.severity)}`}
                      >
                        {severityLabel(risk.severity)}
                      </span>
                      <span className="font-medium text-foreground">{risk.category ?? "未分类"}</span>
                      <Button unstyled
                        variant="ghost"
                        type="button"
                        onClick={openSourceFile}
                        className="text-xs text-muted-foreground hover:text-foreground"
                      >
                        {risk.clauseRef}
                      </Button>
                    </div>
                    <p className="mt-2 leading-6 text-foreground">{risk.issue}</p>
                    {risk.suggestion ? (
                      <div className="mt-2 border-l-2 border-[#D6D3CC] bg-transparent py-1 pl-3 text-muted-foreground">
                        建议：{risk.suggestion}
                      </div>
                    ) : null}
                    {risk.legalBasis ? (
                      <div className="mt-2 text-xs text-muted-foreground">依据：{risk.legalBasis}</div>
                    ) : null}
                  </div>
                ))}
              </div>
            </details>
          )
        })}
        {data.result.riskList.length === 0 ? (
          <div className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
            未识别到明确风险项
          </div>
        ) : null}
      </div>

      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => void handleCopy()} disabled={copying}>
          <Clipboard className="h-4 w-4" />
          {copying ? "复制中..." : "复制全部"}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => void handleExport()} disabled={exporting}>
          <FileDown className="h-4 w-4" />
          {exporting ? "导出中..." : "导出为 .md"}
        </Button>
        <Button type="button" size="sm" onClick={() => void handleDraftSuggestions()}>
          <PenLine className="h-4 w-4" />
          起草修改建议
        </Button>
      </div>
    </div>
  )
}

export function DegradedContractReviewResultCard({
  summary,
}: {
  summary: string
}) {
  return (
    <div className="rounded-lg border bg-[#EEEEEA] p-3 text-sm shadow-sm dark:bg-muted">
      <div className="flex items-center gap-2 font-medium text-foreground">
        <CheckCircle2 className="h-4 w-4 text-emphasis" />
        合同审查
      </div>
      <div className="mt-2 flex items-start gap-2 rounded-md border border-[#D6D3CC] bg-[#FAF9F5] px-3 py-2 text-muted-foreground dark:bg-background">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <p className="whitespace-pre-wrap leading-6">
          {summary || "审查结果详情暂不可用，可根据上方摘要继续追问。"}
        </p>
      </div>
    </div>
  )
}
