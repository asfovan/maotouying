import { useEffect, useState, type ReactNode } from "react"
import { FileSearch, RefreshCw, TriangleAlert } from "lucide-react"
import { WorkflowAccessNotice } from "@/components/workflows/workflow-access-notice"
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
import { useWorkflowActionDecision } from "@/lib/workflow-authorization"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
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
  const executeDecision = useWorkflowActionDecision("contract_review", "execute")
  const canExecute = executeDecision.allowed
  const executeDisabledReason = canExecute
    ? undefined
    : `${executeDecision.message} ${executeDecision.hint}`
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

  function withAccessNotice(content: ReactNode) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <WorkflowAccessNotice decision={executeDecision} />
        <div className="min-h-0 flex-1">{content}</div>
      </div>
    )
  }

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
    return withAccessNotice(
      <div className="skills-reference-surface flex h-full items-center justify-center bg-[var(--skill-canvas)] p-6 text-[var(--skill-foreground)]">
        <div className="flex max-w-md flex-col items-center rounded-[22px] border border-dashed border-[var(--skill-border-strong)] bg-[var(--skill-card)] px-8 py-10 text-center">
          <div className="flex size-12 items-center justify-center rounded-2xl bg-[var(--skill-icon-surface)] text-[var(--skill-icon)]">
            <FileSearch className="size-5" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-lg font-semibold">选择一份合同开始审查</h2>
          <p className="mt-2 text-xs leading-5 text-[var(--skill-muted-foreground)]">
            在案件材料树中右键 PDF 或 DOCX 合同文件，然后选择“合同审查”。
          </p>
          <div className="mt-5 flex items-center gap-2 text-[10px] text-[var(--skill-muted-foreground)]">
            <span className="rounded-full bg-[var(--skill-muted)] px-2 py-1">提取要素</span>
            <span className="rounded-full bg-[var(--skill-muted)] px-2 py-1">扫描风险</span>
            <span className="rounded-full bg-[var(--skill-muted)] px-2 py-1">生成报告</span>
          </div>
        </div>
      </div>,
    )
  }

  if (phase === "configuring") {
    return withAccessNotice(
      <ContractReviewConfigView
        filePath={contractReviewFile}
        value={config}
        onChange={(newConfig: ContractReviewConfig) => reviewStore.setConfig(newConfig)}
        onStart={() => void handleStartReview()}
        disabled={!canExecute}
        disabledReason={executeDisabledReason}
      />,
    )
  }

  if (phase === "analyzing_elements" || phase === "analyzing_risks" || phase === "analyzing_summary") {
    return withAccessNotice(
      <ContractReviewProgress
        phase={phase}
        fileLabel={relativePath(currentCase?.path ?? "", contractReviewFile) ?? getFileName(contractReviewFile)}
        message={progressMessage || "正在执行合同审查..."}
        onCancel={() => reviewStore.cancel()}
      />,
    )
  }

  if (phase === "done" && result && reviewedAt) {
    return withAccessNotice(
      <ContractReviewResults
        fileLabel={relativePath(currentCase?.path ?? "", contractReviewFile) ?? getFileName(contractReviewFile)}
        config={config}
        result={result}
        reviewedAtLabel={formatReviewDate(reviewedAt)}
        onBack={() => setContractReviewFile(null)}
        onSaveNote={() => void handleSaveNote()}
        onSaveDraft={() => void handleSaveDraft()}
        onExportDocx={() => void handleExportDocx()}
        onRetry={() => reviewStore.retryFromConfig()}
        retryDisabled={!canExecute}
        retryDisabledReason={executeDisabledReason}
        savingNote={savingNote}
        savingDraft={savingDraft}
        exportingDocx={exportingDocx}
      />,
    )
  }

  return withAccessNotice(
    <ScrollArea
      fadeEdges
      className="skills-reference-surface h-full min-h-0 bg-[var(--skill-canvas)] text-[var(--skill-foreground)] [--scroll-fade-color:var(--skill-canvas)]"
    >
      <div className="mx-auto flex w-full max-w-[760px] flex-col gap-4 px-4 py-4 sm:px-6 lg:px-8">
        <header className="flex min-w-0 items-center gap-3 border-b border-[var(--skill-border)] pb-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--skill-icon-surface)] text-[var(--skill-icon)]">
            <FileSearch className="size-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight">合同审查</h1>
            <p className="mt-0.5 truncate text-xs text-[var(--skill-muted-foreground)]">
              {getFileName(contractReviewFile)}
            </p>
          </div>
        </header>

        <section className="rounded-[22px] border border-destructive/25 bg-[var(--skill-card)] p-4 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] sm:p-5">
          <div className="flex items-start gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
              <TriangleAlert className="size-4" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold">合同审查失败</h2>
              <p className="mt-1 break-words text-xs leading-5 text-[var(--skill-muted-foreground)]">
                {error ?? "未知错误"}
              </p>
            </div>
          </div>

          {sourceText ? (
            <div className="mt-4 rounded-xl bg-[var(--skill-muted)] px-3 py-2.5 text-xs text-[var(--skill-muted-foreground)]">
              已读取合同正文 {sourceText.length} 字符，可保留当前配置后直接重试。
            </div>
          ) : null}

          <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-[var(--skill-border)] pt-4">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="rounded-full"
              onClick={() => setContractReviewFile(null)}
            >
              关闭
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] shadow-none"
              onClick={() => reviewStore.retryFromConfig()}
              disabled={!canExecute}
              tooltip={executeDisabledReason}
            >
              调整配置
            </Button>
            <Button
              type="button"
              size="sm"
              className="rounded-full bg-[var(--skill-accent)] px-4 text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
              onClick={() => void handleStartReview()}
              disabled={!canExecute}
              tooltip={executeDisabledReason}
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              直接重试
            </Button>
          </div>
        </section>
      </div>
    </ScrollArea>,
  )
}
