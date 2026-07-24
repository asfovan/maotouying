import type { ReactNode } from "react"
import { RefreshCw } from "lucide-react"
import { WorkflowAccessNotice } from "@/components/workflows/workflow-access-notice"
import type { DocumentDesensitizationConfig } from "@/lib/document-desensitization-prompts"
import { useWorkflowActionDecision } from "@/lib/workflow-authorization"
import { getFileName, relativePath } from "@/lib/path-utils"
import { Button } from "@/components/ui/button"
import { DocumentDesensitizationConfigView } from "./document-desensitization-config"
import { DocumentDesensitizationProgress } from "./document-desensitization-progress"
import { DocumentDesensitizationResults } from "./document-desensitization-results"
import { useAppStore } from "@/stores/app-store"
import {
  isDocumentDesensitizingPhase,
  useDocumentDesensitizationStore,
} from "@/stores/document-desensitization-store"

function formatDesensitizationDate(date: Date) {
  return date.toLocaleString("zh-CN")
}

export function DocumentDesensitizationPanel() {
  const executeDecision = useWorkflowActionDecision("document_desensitization", "execute")
  const canExecute = executeDecision.allowed
  const executeDisabledReason = canExecute
    ? undefined
    : `${executeDecision.message} ${executeDecision.hint}`
  const currentCase = useAppStore((state) => state.currentCase)
  const documentDesensitizationFile = useAppStore((state) => state.documentDesensitizationFile)
  const setDocumentDesensitizationFile = useAppStore(
    (state) => state.setDocumentDesensitizationFile,
  )
  const requestDocumentDesensitizationRun = useAppStore(
    (state) => state.requestDocumentDesensitizationRun,
  )
  const setActiveView = useAppStore((state) => state.setActiveView)
  const openFileTab = useAppStore((state) => state.openFileTab)

  const desensitizationStore = useDocumentDesensitizationStore()
  const {
    phase,
    config,
    result,
    desensitizedAt,
    error,
    progressMessage,
    sourceText,
    startedAt,
    durationMs,
    documentFilePath,
  } =
    desensitizationStore
  const activeFilePath = documentDesensitizationFile ?? documentFilePath

  function withAccessNotice(content: ReactNode) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <WorkflowAccessNotice decision={executeDecision} />
        <div className="min-h-0 flex-1">{content}</div>
      </div>
    )
  }

  function handleOpenOutput() {
    if (!result?.outputPath) {
      return
    }

    openFileTab(result.outputPath)
  }

  function handleOpenOrganizedSource() {
    if (!result?.organizedSourcePath) {
      return
    }

    openFileTab(result.organizedSourcePath)
  }

  function handleBackToConfig() {
    setDocumentDesensitizationFile(null)
    desensitizationStore.resetToConfig()
  }

  function handleRunAgain() {
    if (!activeFilePath) {
      return
    }

    requestDocumentDesensitizationRun(activeFilePath)
    setActiveView("document-desensitization")
  }

  if (!activeFilePath || phase === "configuring") {
    return withAccessNotice(
      <DocumentDesensitizationConfigView
        value={config}
        onChange={(nextConfig: DocumentDesensitizationConfig) =>
          desensitizationStore.setConfig(nextConfig)
        }
        disabled={!canExecute}
      />,
    )
  }

  if (isDocumentDesensitizingPhase(phase)) {
    return withAccessNotice(
      <DocumentDesensitizationProgress
        phase={phase}
        fileLabel={
          relativePath(currentCase?.path ?? "", activeFilePath)
          ?? getFileName(activeFilePath)
        }
        message={progressMessage || "正在执行文档脱敏..."}
        startedAt={startedAt}
        onCancel={() => desensitizationStore.cancel()}
      />,
    )
  }

  if (phase === "done" && result && desensitizedAt) {
    return withAccessNotice(
      <DocumentDesensitizationResults
        fileLabel={
          relativePath(currentCase?.path ?? "", activeFilePath)
          ?? getFileName(activeFilePath)
        }
        organizedSourceLabel={
          result.organizedSourcePath && result.organizedSourcePath !== activeFilePath
            ? (
              relativePath(currentCase?.path ?? "", result.organizedSourcePath)
              ?? getFileName(result.organizedSourcePath)
            )
            : null
        }
        outputLabel={
          result.outputPath
            ? (relativePath(currentCase?.path ?? "", result.outputPath) ?? getFileName(result.outputPath))
            : null
        }
        config={config}
        result={result}
        desensitizedAtLabel={formatDesensitizationDate(desensitizedAt)}
        durationMs={durationMs ?? result.durationMs ?? null}
        onOpenOrganizedSource={handleOpenOrganizedSource}
        onOpenOutput={handleOpenOutput}
        onBackToConfig={handleBackToConfig}
        onRunAgain={handleRunAgain}
        runAgainDisabled={!canExecute}
        runAgainDisabledReason={executeDisabledReason}
      />,
    )
  }

  return withAccessNotice(
    <div className="flex h-full items-center justify-center p-8">
      <div className="max-w-xl space-y-4 rounded-2xl border bg-card p-6 text-center shadow-sm">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
          <RefreshCw className="h-7 w-7" />
        </div>
        <h2 className="text-2xl font-semibold">文档脱敏失败</h2>
        <p className="text-sm leading-6 text-muted-foreground">
          {error ?? "未知错误"}
        </p>
        {sourceText ? (
          <div className="rounded-xl bg-muted/40 p-3 text-left text-xs text-muted-foreground">
            已读取文档正文 {sourceText.length} 字符，可调整配置后重试。
          </div>
        ) : null}
        <div className="flex justify-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={handleBackToConfig}
          >
            关闭
          </Button>
          <Button
            type="button"
            onClick={() => desensitizationStore.retryFromConfig()}
            disabled={!canExecute}
            tooltip={executeDisabledReason}
          >
            重新脱敏
          </Button>
        </div>
      </div>
    </div>,
  )
}
