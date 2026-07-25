import { useState, type ReactNode } from "react"
import { FileText, Plus, RefreshCw, ShieldOff, Sparkles, TriangleAlert } from "lucide-react"
import { Tabs, TabsContent, TabsIndicator, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { WorkflowAccessNotice } from "@/components/workflows/workflow-access-notice"
import {
  validateDocumentDesensitizationConfig,
} from "@/lib/document-desensitization-prompts"
import { useWorkflowActionDecision } from "@/lib/workflow-authorization"
import { getFileName, relativePath } from "@/lib/path-utils"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  DocumentDesensitizationConfigView,
  type DocumentDesensitizationConfigScope,
} from "./document-desensitization-config"
import { DocumentDesensitizationHistorySidebar } from "./document-desensitization-history-sidebar"
import { DocumentDesensitizationProgress } from "./document-desensitization-progress"
import { DocumentDesensitizationResults } from "./document-desensitization-results"
import { useAppStore } from "@/stores/app-store"
import {
  isDocumentDesensitizingPhase,
  useDocumentDesensitizationStore,
} from "@/stores/document-desensitization-store"
import { showToast } from "@/stores/toast-store"

function formatDesensitizationDate(date: Date) {
  return date.toLocaleString("zh-CN")
}

type DocumentDesensitizationHomeTab = DocumentDesensitizationConfigScope | "history"

export function DocumentDesensitizationPanel() {
  const [homeTab, setHomeTab] = useState<DocumentDesensitizationHomeTab>("all")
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
    globalConfig,
    globalConfigSaveStatus,
    resultConfigSnapshot,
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
  const activeFileLabel = activeFilePath
    ? (relativePath(currentCase?.path ?? "", activeFilePath) ?? getFileName(activeFilePath))
    : null
  const globalConfigLoading = globalConfigSaveStatus === "loading"
  const configError = validateDocumentDesensitizationConfig(globalConfig)
  const startDisabled = !activeFilePath || !canExecute || globalConfigLoading || Boolean(configError)
  const startDisabledReason = !canExecute
    ? executeDisabledReason
    : !activeFilePath
      ? "请先选择待处理源文件"
      : globalConfigLoading ? "正在加载本账号的全局字段配置" : configError ?? undefined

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

  function handleOpenSource() {
    if (!activeFilePath) {
      return
    }

    openFileTab(activeFilePath)
  }

  function handleOpenOrganizedSource() {
    if (!result?.organizedSourcePath) {
      return
    }

    openFileTab(result.organizedSourcePath)
  }

  function handleBackToConfig() {
    setHomeTab("all")
    if (activeFilePath) {
      setDocumentDesensitizationFile(activeFilePath)
    }
    desensitizationStore.resetToConfig()
  }

  function handleClose() {
    setDocumentDesensitizationFile(null)
    desensitizationStore.resetToHome()
  }

  function handleStart() {
    if (!activeFilePath) {
      return
    }

    desensitizationStore.prepareNewRun()
    requestDocumentDesensitizationRun(activeFilePath)
    setActiveView("document-desensitization")
  }

  function handleReplaceCurrentResult() {
    if (!activeFilePath || !desensitizationStore.prepareHistoryReplacement()) {
      showToast("当前脱敏历史记录不可覆盖，请重新打开历史记录后再试", "error")
      return
    }
    requestDocumentDesensitizationRun(activeFilePath)
    setActiveView("document-desensitization")
  }

  function handleAddCustomField() {
    desensitizationStore.setGlobalConfig({
      ...globalConfig,
      customFields: [
        ...globalConfig.customFields,
        {
          id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          title: "",
          description: "",
          enabled: true,
        },
      ],
    })
  }

  if (!activeFilePath || phase === "idle" || phase === "configuring") {
    return withAccessNotice(
      <Tabs
        value={homeTab}
        onValueChange={(value) => {
          if (
            value === "all"
            || value === "builtin"
            || value === "custom"
            || value === "history"
          ) {
            setHomeTab(value)
          }
        }}
        className="skills-reference-surface h-full min-h-0 gap-0 bg-[var(--skill-canvas)] text-[var(--skill-foreground)]"
      >
        <div className="flex shrink-0 flex-col gap-2 border-b border-[var(--skill-border)] px-4 py-2 sm:px-6">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <TabsList className="relative h-8 w-full max-w-full rounded-full bg-[var(--skill-muted)] p-0.5 sm:w-fit" aria-label="文档脱敏主页">
              <TabsIndicator className="rounded-full bg-[var(--skill-card)] shadow-[0_1px_3px_rgb(31_38_33_/_10%)]" />
              <TabsTrigger
                value="all"
                className="z-10 h-7 rounded-full px-2 text-xs text-[var(--skill-muted-foreground)] data-active:bg-transparent data-active:text-[var(--skill-foreground)] data-active:shadow-none sm:px-3"
              >
                全部
              </TabsTrigger>
              <TabsTrigger
                value="builtin"
                className="z-10 h-7 rounded-full px-2 text-xs text-[var(--skill-muted-foreground)] data-active:bg-transparent data-active:text-[var(--skill-foreground)] data-active:shadow-none sm:px-3"
              >
                内置
              </TabsTrigger>
              <TabsTrigger
                value="custom"
                className="z-10 h-7 rounded-full px-2 text-xs text-[var(--skill-muted-foreground)] data-active:bg-transparent data-active:text-[var(--skill-foreground)] data-active:shadow-none sm:px-3"
              >
                自定义
              </TabsTrigger>
              <TabsTrigger
                value="history"
                className="z-10 h-7 rounded-full px-2 text-xs text-[var(--skill-muted-foreground)] data-active:bg-transparent data-active:text-[var(--skill-foreground)] data-active:shadow-none sm:px-3"
              >
                脱敏历史
              </TabsTrigger>
            </TabsList>

            {homeTab !== "history" ? (
              <div className="ml-auto flex shrink-0 items-center gap-2">
                {homeTab === "all" || homeTab === "custom" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleAddCustomField}
                    disabled={!canExecute || globalConfigLoading}
                    tooltip={!canExecute ? executeDisabledReason : globalConfigLoading ? "正在加载本账号的全局字段配置" : undefined}
                    tooltipSide="bottom"
                    className="h-8 rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] px-3 text-xs shadow-none"
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    自定义字段
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  onClick={handleStart}
                  disabled={startDisabled}
                  tooltip={startDisabled ? startDisabledReason : undefined}
                  tooltipSide="bottom"
                  className="h-8 rounded-full bg-[var(--skill-accent)] px-4 text-xs text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
                >
                  <Sparkles className="size-3.5" aria-hidden="true" />
                  开始脱敏
                </Button>
              </div>
            ) : null}
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--skill-muted-foreground)]">
            <span className="flex min-w-0 flex-1 basis-[240px] items-center gap-1.5">
              <FileText className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="shrink-0">当前待处理源文件：</span>
              <span className="min-w-0 truncate text-[var(--skill-foreground)]">
                {activeFileLabel ?? "未选择文件"}
              </span>
            </span>
          </div>
        </div>

        <TabsContent value="all" className="min-h-0 min-w-0 overflow-hidden">
          <DocumentDesensitizationConfigView
            value={globalConfig}
            onChange={desensitizationStore.setGlobalConfig}
            scope="all"
            disabled={!canExecute || globalConfigLoading}
          />
        </TabsContent>
        <TabsContent value="builtin" className="min-h-0 min-w-0 overflow-hidden">
          <DocumentDesensitizationConfigView
            value={globalConfig}
            onChange={desensitizationStore.setGlobalConfig}
            scope="builtin"
            disabled={!canExecute || globalConfigLoading}
          />
        </TabsContent>
        <TabsContent value="custom" className="min-h-0 min-w-0 overflow-hidden">
          <DocumentDesensitizationConfigView
            value={globalConfig}
            onChange={desensitizationStore.setGlobalConfig}
            scope="custom"
            disabled={!canExecute || globalConfigLoading}
          />
        </TabsContent>
        <TabsContent value="history" className="min-h-0 min-w-0 overflow-hidden">
          <DocumentDesensitizationHistorySidebar />
        </TabsContent>
      </Tabs>,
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
        config={resultConfigSnapshot ?? globalConfig}
        result={result}
        desensitizedAtLabel={formatDesensitizationDate(desensitizedAt)}
        durationMs={durationMs ?? result.durationMs ?? null}
        onBackToHome={handleBackToConfig}
        onOpenSource={handleOpenSource}
        onOpenOrganizedSource={handleOpenOrganizedSource}
        onOpenOutput={handleOpenOutput}
        onRunAgain={handleReplaceCurrentResult}
        runAgainDisabled={startDisabled}
        runAgainDisabledReason={startDisabledReason}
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
            <ShieldOff className="size-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight">文档脱敏</h1>
            <p className="mt-0.5 truncate text-xs text-[var(--skill-muted-foreground)]">
              {activeFilePath ? getFileName(activeFilePath) : "未选择文件"}
            </p>
          </div>
        </header>

        <section className="rounded-[22px] border border-destructive/25 bg-[var(--skill-card)] p-4 shadow-[0_1px_2px_rgb(31_38_33_/_3%)] sm:p-5">
          <div className="flex items-start gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
              <TriangleAlert className="size-4" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold">文档脱敏失败</h2>
              <p className="mt-1 break-words text-xs leading-5 text-[var(--skill-muted-foreground)]">
                {error ?? "未知错误"}
              </p>
            </div>
          </div>

          {sourceText ? (
            <div className="mt-4 rounded-xl bg-[var(--skill-muted)] px-3 py-2.5 text-xs text-[var(--skill-muted-foreground)]">
              已读取文档正文 {sourceText.length.toLocaleString("zh-CN")} 字符，可保留当前字段配置后直接重试。
            </div>
          ) : null}

          <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-[var(--skill-border)] pt-4">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="rounded-full"
              onClick={handleClose}
            >
              关闭
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-full border-[var(--skill-border)] bg-[var(--skill-card)] shadow-none"
              onClick={handleBackToConfig}
              disabled={startDisabled}
              tooltip={startDisabledReason}
            >
              调整字段
            </Button>
            <Button
              type="button"
              size="sm"
              className="rounded-full bg-[var(--skill-accent)] px-4 text-[var(--skill-accent-foreground)] shadow-none hover:bg-[var(--skill-accent-hover)] hover:text-[var(--skill-accent-foreground)]"
              onClick={handleStart}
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
