import { useEffect, useState } from "react"
import { FileSearch, RefreshCw } from "lucide-react"
import { fileExists, listDirectory, preprocessFile, readFile, writeFile } from "@/commands/fs"
import {
  appendContractReviewRecord,
  type ContractReviewHistoryRecord,
} from "@/lib/contract-review-history"
import { ensureSharedOcrText, isOcrConflictErrorMessage, readGlobalOcrCache } from "@/lib/ocr-cache"
import { exportToDocx } from "@/lib/draft-export-docx"
import { markdownToHtml } from "@/lib/draft-markdown-bridge"
import { sanitizeFilename } from "@/lib/file-name"
import { useOcrAvailability } from "@/hooks/use-llm-config-for-ocr"
import { streamChat, type ChatMessage } from "@/lib/llm-client"
import { validateChatLlmConfig } from "@/lib/llm-config"
import {
  buildElementsMessages,
  buildRisksMessages,
  buildSummaryMessages,
  CONTRACT_FOCUS_LABELS,
  CONTRACT_PERSPECTIVE_LABELS,
  CONTRACT_TYPE_LABELS,
  type ContractElements,
  type ContractReviewConfig,
  type ContractReviewResult,
  type ContractRisk,
  type ContractSummary,
} from "@/lib/contract-review-prompts"
import { getFileName, getFileStem, joinPath, relativePath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { useContractReviewStore } from "@/stores/contract-review-store"
import { showToast } from "@/stores/toast-store"
import { Button } from "@/components/ui/button"
import { ContractReviewConfig as ContractReviewConfigView } from "./contract-review-config"
import { ContractReviewProgress } from "./contract-review-progress"
import { ContractReviewResults } from "./contract-review-results"

function stripCodeFence(content: string) {
  const trimmed = content.trim()
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  return fenced?.[1]?.trim() ?? trimmed
}

function parseJsonObject(content: string) {
  const normalized = stripCodeFence(content)
  const start = normalized.indexOf("{")
  const end = normalized.lastIndexOf("}")
  const candidate =
    start >= 0 && end >= start ? normalized.slice(start, end + 1) : normalized

  return JSON.parse(candidate) as Record<string, unknown>
}

function asString(value: unknown, fallback = "") {
  return typeof value === "string" ? value.trim() : fallback
}

function asNullableString(value: unknown) {
  const normalized = asString(value)
  return normalized || null
}

function asStringArray(value: unknown) {
  if (!Array.isArray(value)) {
    return []
  }

  return value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean)
}

function normalizeElements(payload: Record<string, unknown>): ContractElements {
  return {
    party_a: asString(payload.party_a, "未识别"),
    party_b: asString(payload.party_b, "未识别"),
    contract_type: asString(payload.contract_type, "未识别"),
    subject: asString(payload.subject, "未识别"),
    amount: asNullableString(payload.amount),
    start_date: asNullableString(payload.start_date),
    end_date: asNullableString(payload.end_date),
    jurisdiction: asNullableString(payload.jurisdiction),
    key_obligations: asStringArray(payload.key_obligations),
  }
}

function normalizeRisks(payload: Record<string, unknown>): ContractRisk[] {
  const risks = Array.isArray(payload.risks) ? payload.risks : []
  return risks.map((item) => {
    const risk = (item ?? {}) as Record<string, unknown>
    const severity = asString(risk.severity) as ContractRisk["severity"]
    return {
      severity: severity === "high" || severity === "low" ? severity : "medium",
      category: asString(risk.category, "未分类"),
      clause_reference: asString(risk.clause_reference, "条款位置未识别"),
      description: asString(risk.description, "未给出风险说明"),
      suggestion: asString(risk.suggestion, "未给出修改建议"),
    }
  })
}

function normalizeSummary(payload: Record<string, unknown>): ContractSummary {
  const overall = asString(payload.overall_assessment) as ContractSummary["overall_assessment"]
  return {
    overall_assessment:
      overall === "high_risk" || overall === "low_risk" ? overall : "medium_risk",
    summary: asString(payload.summary, "未生成综合评估。"),
    top_priorities: asStringArray(payload.top_priorities),
  }
}

function formatReviewDate(date: Date) {
  return date.toLocaleString("zh-CN")
}

function buildReviewBaseName(filePath: string, reviewedAt: Date) {
  const fileStem = sanitizeFilename(getFileStem(filePath)) || "contract"
  const dateStamp = reviewedAt.toISOString().slice(0, 10).replace(/-/g, "")
  return `contract-review-${fileStem}-${dateStamp}`
}

async function collectModelResponse(
  config: ReturnType<typeof useAppStore.getState>["llmConfig"],
  messages: ChatMessage[],
  signal: AbortSignal,
) {
  let response = ""
  let streamError: Error | null = null

  await streamChat(
    config,
    messages,
    {
      onToken: (token) => {
        response += token
      },
      onDone: () => {},
      onError: (error) => {
        streamError = error
      },
    },
    { signal },
  )

  if (streamError) {
    throw streamError
  }

  return response.trim()
}

export function ContractReviewPanel() {
  const currentCase = useAppStore((state) => state.currentCase)
  const llmConfig = useAppStore((state) => state.llmConfig)
  const contractReviewFile = useAppStore((state) => state.contractReviewFile)
  const setContractReviewFile = useAppStore((state) => state.setContractReviewFile)
  const setFileTree = useAppStore((state) => state.setFileTree)
  const bumpDataVersion = useAppStore((state) => state.bumpDataVersion)
  const ocrAvailability = useOcrAvailability()

  const reviewStore = useContractReviewStore()
  const { phase, config, result, reviewedAt, error, progressMessage, sourceText } = reviewStore

  // UI-only transient state (not related to background review lifecycle)
  const [savingNote, setSavingNote] = useState(false)
  const [savingDraft, setSavingDraft] = useState(false)
  const [exportingDocx, setExportingDocx] = useState(false)

  useEffect(() => {
    if (!contractReviewFile) {
      return
    }

    // reviewFilePath is stored in the Zustand store and survives component unmount/remount.
    // Only reset when the user has selected a genuinely different file; returning to the
    // same view after navigating away must not wipe an in-progress or completed review.
    if (contractReviewFile !== useContractReviewStore.getState().reviewFilePath) {
      reviewStore.resetForNewFile(contractReviewFile)
    }
  }, [contractReviewFile]) // eslint-disable-line react-hooks/exhaustive-deps

  async function refreshCaseTree() {
    if (!currentCase) {
      return
    }

    try {
      const tree = await listDirectory(currentCase.path)
      setFileTree(tree)
    } catch {
      // Non-fatal.
    }
  }

  async function readContractContent(filePath: string) {
    const lowerPath = filePath.toLowerCase()
    const canUseSharedOcr =
      lowerPath.endsWith(".pdf") ||
      lowerPath.endsWith(".docx") ||
      lowerPath.endsWith(".jpg") ||
      lowerPath.endsWith(".jpeg") ||
      lowerPath.endsWith(".png")

    if (canUseSharedOcr) {
      if (currentCase) {
        const cached = await readGlobalOcrCache(currentCase.path, filePath)
        if (cached) {
          return cached
        }
      }
    }

    if (currentCase && canUseSharedOcr) {
      try {
        const result = await ensureSharedOcrText({
          casePath: currentCase.path,
          absoluteFilePath: filePath,
          ocrConfig: ocrAvailability.config,
          owner: "contract-review",
          bumpDataVersion: true,
          onProgress: (progress) => reviewStore.setProgressMessage(progress.message),
        })
        if (result.text.trim()) {
          return result.text
        }
      } catch (error) {
        if (isOcrConflictErrorMessage(error instanceof Error ? error.message : String(error))) {
          throw error
        }

        if (!(lowerPath.endsWith(".pdf") || lowerPath.endsWith(".docx"))) {
          throw error
        }

        // Fall through to legacy extraction.
      }
    }

    if (lowerPath.endsWith(".pdf") || lowerPath.endsWith(".docx") || lowerPath.endsWith(".xlsx") || lowerPath.endsWith(".doc")) {
      const extracted = (await preprocessFile(filePath)).trim()
      if (
        extracted &&
        extracted !== "no preprocessing needed" &&
        !extracted.startsWith("[Document:") &&
        !extracted.startsWith("[Binary file:")
      ) {
        return extracted
      }
    }

    const content = (await readFile(filePath)).trim()
    if (
      !content ||
      content.startsWith("[Document:") ||
      content.startsWith("[Image:") ||
      content.startsWith("[Binary file:")
    ) {
      throw new Error("未能提取合同正文，请先确认文件包含可读文本，或在设置中启用 OCR 后重试。")
    }

    return content
  }

  async function resolveUniqueCasePath(folder: "notes" | "exports", baseName: string, extension: "md" | "docx") {
    if (!currentCase) {
      throw new Error("未打开案件")
    }

    for (let index = 0; index < 100; index += 1) {
      const suffix = index === 0 ? "" : `-${index + 1}`
      const candidate = joinPath(currentCase.path, folder, `${baseName}${suffix}.${extension}`)
      if (!(await fileExists(candidate))) {
        return candidate
      }
    }

    return joinPath(currentCase.path, folder, `${baseName}-${Date.now()}.${extension}`)
  }

  function buildReviewMarkdown(fileLabel: string, reviewResult: ContractReviewResult, reviewedAtValue: Date) {
    return [
      "# 合同审查报告",
      "",
      `- 文件：${fileLabel}`,
      `- 合同类型：${CONTRACT_TYPE_LABELS[config.contractType]}`,
      `- 代理立场：${CONTRACT_PERSPECTIVE_LABELS[config.perspective]}`,
      `- 重点关注：${
        config.focusAreas.length > 0
          ? config.focusAreas.map((item) => CONTRACT_FOCUS_LABELS[item]).join("、")
          : "未额外指定"
      }`,
      `- 审查时间：${formatReviewDate(reviewedAtValue)}`,
      "",
      "## 合同要素",
      "",
      `- 甲方：${reviewResult.elements.party_a}`,
      `- 乙方：${reviewResult.elements.party_b}`,
      `- 识别合同类型：${reviewResult.elements.contract_type}`,
      `- 合同标的：${reviewResult.elements.subject}`,
      `- 金额：${reviewResult.elements.amount ?? "未明确"}`,
      `- 起始日期：${reviewResult.elements.start_date ?? "未明确"}`,
      `- 终止日期：${reviewResult.elements.end_date ?? "未明确"}`,
      `- 争议解决 / 管辖：${reviewResult.elements.jurisdiction ?? "未明确"}`,
      "",
      "### 核心义务",
      "",
      ...(reviewResult.elements.key_obligations.length > 0
        ? reviewResult.elements.key_obligations.map((item) => `- ${item}`)
        : ["- 未提取到明确核心义务"]),
      "",
      "## 风险项",
      "",
      ...(reviewResult.risks.length > 0
        ? reviewResult.risks.flatMap((risk, index) => [
            `### ${index + 1}. ${risk.category}`,
            "",
            `- 严重程度：${risk.severity}`,
            `- 条款位置：${risk.clause_reference}`,
            `- 风险描述：${risk.description}`,
            `- 修改建议：${risk.suggestion}`,
            "",
          ])
        : ["- 未识别到明确风险项", ""]),
      "## 综合评估",
      "",
      `- 风险等级：${reviewResult.summary.overall_assessment}`,
      "",
      reviewResult.summary.summary,
      "",
      "### 优先处理事项",
      "",
      ...(reviewResult.summary.top_priorities.length > 0
        ? reviewResult.summary.top_priorities.map((item) => `- ${item}`)
        : ["- 暂无明确优先事项"]),
      "",
    ].join("\n")
  }

  async function handleStartReview() {
    if (!currentCase || !contractReviewFile) {
      showToast("请先在文件树选择待审查合同", "error")
      return
    }

    const configError = validateChatLlmConfig(llmConfig)
    if (configError) {
      reviewStore.setError(configError)
      showToast(configError, "error")
      return
    }

    const controller = new AbortController()
    reviewStore.setAbortController(controller)
    reviewStore.setPhase("analyzing_elements")
    reviewStore.setProgressMessage("正在读取合同正文...")

    try {
      const fileLabel = relativePath(currentCase.path, contractReviewFile) ?? getFileName(contractReviewFile)
      const contractText = await readContractContent(contractReviewFile)
      reviewStore.setSourceText(contractText)

      reviewStore.setProgressMessage("正在提取合同要素...")
      const elementsResponse = await collectModelResponse(
        llmConfig,
        buildElementsMessages(fileLabel, contractText),
        controller.signal,
      )
      const elements = normalizeElements(parseJsonObject(elementsResponse))

      reviewStore.setPhase("analyzing_risks")
      reviewStore.setProgressMessage("正在扫描风险条款...")
      const risksResponse = await collectModelResponse(
        llmConfig,
        buildRisksMessages(contractText, elements, config),
        controller.signal,
      )
      const risks = normalizeRisks(parseJsonObject(risksResponse))

      reviewStore.setPhase("analyzing_summary")
      reviewStore.setProgressMessage("正在生成综合评估...")
      const summaryResponse = await collectModelResponse(
        llmConfig,
        buildSummaryMessages(contractText, elements, risks),
        controller.signal,
      )
      const summary = normalizeSummary(parseJsonObject(summaryResponse))
      const reviewedAt = new Date()
      const reviewResult = { elements, risks, summary }
      reviewStore.setResult(reviewResult, reviewedAt)

      if (currentCase) {
        const record: ContractReviewHistoryRecord = {
          id: crypto.randomUUID(),
          contractFilePath: contractReviewFile,
          contractFileName: fileLabel,
          contractType: config.contractType,
          perspective: config.perspective,
          reviewedAt: reviewedAt.toISOString(),
          overallAssessment: summary.overall_assessment,
          riskCount: risks.length,
          config,
          result: reviewResult,
        }
        appendContractReviewRecord(currentCase.path, record).catch(() => {})
      }
    } catch (reviewError) {
      if (controller.signal.aborted) {
        // User cancelled — go back to config instead of error state
        reviewStore.retryFromConfig()
        return
      }
      const message =
        reviewError instanceof Error ? reviewError.message : String(reviewError)
      reviewStore.setError(message)
      showToast(`合同审查失败：${message}`, "error")
    }
  }

  async function saveReviewMarkdown(folder: "notes" | "drafts") {
    if (!currentCase || !contractReviewFile || !result || !reviewedAt) {
      return
    }

    const fileLabel = relativePath(currentCase.path, contractReviewFile) ?? getFileName(contractReviewFile)
    const baseName = buildReviewBaseName(contractReviewFile, reviewedAt)
    const markdown = buildReviewMarkdown(fileLabel, result, reviewedAt)
    const savePath = await resolveUniqueCasePath(folder, baseName, "md")
    await writeFile(savePath, markdown)
    await refreshCaseTree()
    bumpDataVersion()
    return savePath
  }

  async function handleSaveNote() {
    setSavingNote(true)
    try {
      const savePath = await saveReviewMarkdown("notes")
      showToast(`审查报告已保存到笔记：${savePath}`, "success")
    } catch (saveError) {
      showToast(
        `保存合同审查笔记失败：${saveError instanceof Error ? saveError.message : String(saveError)}`,
        "error",
      )
    } finally {
      setSavingNote(false)
    }
  }

  async function handleSaveDraft() {
    setSavingDraft(true)
    try {
      const savePath = await saveReviewMarkdown("drafts")
      showToast(`审查报告已保存到草稿：${savePath}`, "success")
    } catch (saveError) {
      showToast(
        `保存合同审查草稿失败：${saveError instanceof Error ? saveError.message : String(saveError)}`,
        "error",
      )
    } finally {
      setSavingDraft(false)
    }
  }

  async function handleExportDocx() {
    if (!currentCase || !contractReviewFile || !result || !reviewedAt) {
      return
    }

    const fileLabel = relativePath(currentCase.path, contractReviewFile) ?? getFileName(contractReviewFile)
    const baseName = buildReviewBaseName(contractReviewFile, reviewedAt)
    const markdown = buildReviewMarkdown(fileLabel, result, reviewedAt)

    setExportingDocx(true)
    try {
      const exportPath = await resolveUniqueCasePath("exports", baseName, "docx")
      const exportStem = getFileStem(exportPath)
      const html = await markdownToHtml(markdown)
      await exportToDocx(html, contractReviewFile, exportStem)
      await refreshCaseTree()
      bumpDataVersion()
      showToast(`合同审查 DOCX 已导出：${exportPath}`, "success")
    } catch (exportError) {
      showToast(
        `导出合同审查 DOCX 失败：${exportError instanceof Error ? exportError.message : String(exportError)}`,
        "error",
      )
    } finally {
      setExportingDocx(false)
    }
  }

  if (!contractReviewFile) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="max-w-md space-y-3 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <FileSearch className="h-7 w-7" />
          </div>
          <h2 className="text-2xl font-semibold">合同审查</h2>
          <p className="text-sm text-muted-foreground">
            请在文件树中右键 PDF / DOCX 合同文件，然后选择"合同审查"。
          </p>
        </div>
      </div>
    )
  }

  if (phase === "configuring") {
    return (
      <ContractReviewConfigView
        filePath={contractReviewFile}
        value={config}
        onChange={(newConfig: ContractReviewConfig) => reviewStore.setConfig(newConfig)}
        onStart={() => void handleStartReview()}
      />
    )
  }

  if (phase === "analyzing_elements" || phase === "analyzing_risks" || phase === "analyzing_summary") {
    return (
      <ContractReviewProgress
        phase={phase}
        fileLabel={relativePath(currentCase?.path ?? "", contractReviewFile) ?? getFileName(contractReviewFile)}
        message={progressMessage || "正在执行合同审查..."}
      />
    )
  }

  if (phase === "done" && result && reviewedAt) {
    return (
      <ContractReviewResults
        fileLabel={relativePath(currentCase?.path ?? "", contractReviewFile) ?? getFileName(contractReviewFile)}
        config={config}
        result={result}
        reviewedAtLabel={formatReviewDate(reviewedAt)}
        onSaveNote={() => void handleSaveNote()}
        onSaveDraft={() => void handleSaveDraft()}
        onExportDocx={() => void handleExportDocx()}
        onRetry={() => reviewStore.retryFromConfig()}
        savingNote={savingNote}
        savingDraft={savingDraft}
        exportingDocx={exportingDocx}
      />
    )
  }

  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="max-w-xl space-y-4 rounded-2xl border bg-card p-6 text-center shadow-sm">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
          <RefreshCw className="h-7 w-7" />
        </div>
        <h2 className="text-2xl font-semibold">合同审查失败</h2>
        <p className="text-sm leading-6 text-muted-foreground">
          {error ?? "未知错误"}
        </p>
        {sourceText ? (
          <div className="rounded-xl bg-muted/40 p-3 text-left text-xs text-muted-foreground">
            已读取合同正文 {sourceText.length} 字符，可调整配置后重试。
          </div>
        ) : null}
        <div className="flex justify-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setContractReviewFile(null)
            }}
          >
            关闭
          </Button>
          <Button
            type="button"
            onClick={() => reviewStore.retryFromConfig()}
          >
            重新审查
          </Button>
        </div>
      </div>
    </div>
  )
}
