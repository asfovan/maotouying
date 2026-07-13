import { useEffect, useState } from "react"
import { FileSearch, RefreshCw } from "lucide-react"
import { fileExists, listDirectory, writeFile } from "@/commands/fs"
import { exportToDocx } from "@/lib/draft-export-docx"
import { markdownToHtml } from "@/lib/draft-markdown-bridge"
import { sanitizeFilename } from "@/lib/file-name"
import { validateChatLlmConfig } from "@/lib/llm-config"
import { runContractReviewTask } from "@/lib/contract-review-task"
import {
  CONTRACT_FOCUS_LABELS,
  CONTRACT_PERSPECTIVE_LABELS,
  CONTRACT_TYPE_LABELS,
  type ContractReviewConfig,
  type ContractReviewResult,
} from "@/lib/contract-review-prompts"
import { getFileName, getFileStem, joinPath, relativePath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { useContractReviewStore } from "@/stores/contract-review-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import { createAppError, toAppError } from "@/lib/app-error"
import { Button } from "@/components/ui/button"
import { ContractReviewConfig as ContractReviewConfigView } from "./contract-review-config"
import { ContractReviewProgress } from "./contract-review-progress"
import { ContractReviewResults } from "./contract-review-results"

function formatReviewDate(date: Date) {
  return date.toLocaleString("zh-CN")
}

function buildReviewBaseName(filePath: string, reviewedAt: Date) {
  const fileStem = sanitizeFilename(getFileStem(filePath)) || "contract"
  const dateStamp = reviewedAt.toISOString().slice(0, 10).replace(/-/g, "")
  return `contract-review-${fileStem}-${dateStamp}`
}

export function ContractReviewPanel() {
  const currentCase = useAppStore((state) => state.currentCase)
  const llmConfig = useAppStore((state) => state.llmConfig)
  const contractReviewFile = useAppStore((state) => state.contractReviewFile)
  const setContractReviewFile = useAppStore((state) => state.setContractReviewFile)
  const setFileTree = useAppStore((state) => state.setFileTree)
  const bumpDataVersion = useAppStore((state) => state.bumpDataVersion)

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

  async function resolveUniqueCasePath(
    folder: "drafts" | "notes" | "exports",
    baseName: string,
    extension: "md" | "docx",
  ) {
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
      showErrorToast(createAppError("MISSING_CONFIG", "请先在文件树选择待审查合同。"))
      return
    }

    const configError = validateChatLlmConfig(llmConfig)
    if (configError) {
      reviewStore.setError(configError)
      showErrorToast(createAppError("MISSING_CONFIG", configError))
      return
    }

    reviewStore.setPhase("analyzing_elements")
    reviewStore.setProgressMessage("正在读取合同正文...")

    try {
      const taskResult = await runContractReviewTask(
        {
          path: contractReviewFile,
          config,
        },
        {
          casePath: currentCase.path,
          llmConfig,
          onAbortController: (controller) => reviewStore.setAbortController(controller),
          onSourceText: (text) => reviewStore.setSourceText(text),
          onProgress: (progress) => {
            reviewStore.setProgressMessage(progress.message)
            if (progress.phase === "reading") {
              reviewStore.setPhase("analyzing_elements")
              return
            }
            reviewStore.setPhase(progress.phase)
          },
        },
      )

      if (taskResult.status === "failed") {
        if (taskResult.error?.code === "ABORTED") {
          reviewStore.setAbortController(null)
          reviewStore.retryFromConfig()
          return
        }
        const fallback = new Error(taskResult.error?.message ?? "合同审查失败")
        const appError = toAppError(fallback)
        reviewStore.setError(appError.hint ? `${appError.detail}（${appError.hint}）` : appError.detail)
        showErrorToast(fallback, { operation: "合同审查" })
        return
      }

      if (!taskResult.reviewResult) {
        throw createAppError("UNKNOWN", "合同审查结果缺失。", {
          hint: "请重试一次；若仍失败，请提供文件 + 模型组合给开发同事。",
        })
      }

      reviewStore.setResult(taskResult.reviewResult, new Date(taskResult.reviewedAt))
      if (taskResult.warnings?.length) {
        showToast(taskResult.warnings.join("\n"), "warning")
      }
    } catch (reviewError) {
      const appError = toAppError(reviewError)
      if (appError.code !== "ABORTED") {
        reviewStore.setError(appError.hint ? `${appError.detail}（${appError.hint}）` : appError.detail)
        showErrorToast(reviewError, { operation: "合同审查" })
      }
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
