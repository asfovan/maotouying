import { useState, useRef, useCallback, useEffect, type ReactNode } from "react"
import { convertFileSrc } from "@tauri-apps/api/core"
import {
  FileText,
  Image as ImageIcon,
  Film,
  Music,
  FileSpreadsheet,
  FileQuestion,
  Eye,
  ExternalLink,
  RefreshCw,
  ScanText,
  X,
} from "lucide-react"
import { getFileCategory, getCodeLanguage } from "@/lib/file-types"
import type { FileCategory } from "@/lib/file-types"
import { createAppError, getLegacyOfficeHint, isLegacyOfficeExtension } from "@/lib/app-error"
import { DocxPreview } from "@/components/editor/docx-preview"
import { SafePdfPreview } from "@/components/editor/safe-pdf-preview"
import { WorkspaceFilePreviewHeader } from "@/components/editor/workspace-file-preview-header"
import { getFileExtension, getFileName } from "@/lib/path-utils"
import { cn } from "@/lib/utils"
import { MarkdownContent } from "@/components/markdown/markdown-content"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { deleteFile, fileExists, listDirectory, readFile } from "@/commands/fs"
import type { DocumentReadProgress } from "@/commands/documents"
import { useOcrAvailability, type OcrAvailability } from "@/hooks/use-llm-config-for-ocr"
import { getDocumentReadExtension, isImageOcrExtension } from "@/lib/document-read-strategy"
import {
  getFilePreviewExtractionAction,
  shouldShowFilePreviewExtraction,
} from "@/lib/file-preview-actions"
import { validateChatLlmConfig } from "@/lib/llm-config"
import { buildDocumentDraftPath, buildLegacyDocumentSidecarPath } from "@/lib/ocr-draft"
import { extractAndOrganizeDocument } from "@/lib/document-extract-pipeline"
import { useAppStore } from "@/stores/app-store"
import { useBackgroundTaskStore } from "@/stores/background-task-store"
import { showErrorToast, showToast } from "@/stores/toast-store"

interface FilePreviewProps {
  filePath: string
  textContent: string
  hideContentHeader?: boolean
  flatWorkspaceSurface?: boolean
  hideExtractionAction?: boolean
  workspaceHeader?: {
    onClose: () => void
    onOpenInTab?: () => void
    status?: ReactNode
    statusVariant?: "default" | "warning" | "error"
    surfaceClassName?: string
  }
}

function getExtractionTaskProgress(
  message: string,
  documentProgress?: DocumentReadProgress,
) {
  if (message.includes("命中整理后文档")) {
    return { progress: message, progressRatio: 0.8 }
  }
  const organizingMatch = message.match(/正在整理\s*(\d+)\/(\d+)\s*段/)
  if (organizingMatch) {
    const done = Number.parseInt(organizingMatch[1], 10)
    const total = Number.parseInt(organizingMatch[2], 10)
    const ratio = total > 0 ? done / total : 0
    return { progress: message, progressRatio: Math.min(0.88, 0.55 + ratio * 0.3) }
  }
  if (
    documentProgress?.totalPages
    && documentProgress.totalPages > 0
    && documentProgress.completedPages !== undefined
  ) {
    const ratio = Math.min(1, documentProgress.completedPages / documentProgress.totalPages)
    return { progress: message, progressRatio: Math.min(0.55, 0.15 + ratio * 0.4) }
  }
  if (message.includes("准备整理") || message.includes("整理 Markdown")) {
    return { progress: message, progressRatio: 0.65 }
  }
  if (message.includes("保存整理后正文")) {
    return { progress: message, progressRatio: 0.9 }
  }
  if (message.includes("OCR") || message.includes("正在识别 PDF") || message.includes("扫描页")) {
    return { progress: message, progressRatio: 0.45 }
  }
  if (message.includes("提取正文") || message.includes("正文缓存")) {
    return { progress: message, progressRatio: 0.35 }
  }

  return { progress: message, progressRatio: 0.3 }
}

export function FilePreview({
  filePath,
  textContent,
  hideContentHeader = false,
  flatWorkspaceSurface = false,
  hideExtractionAction = false,
  workspaceHeader,
}: FilePreviewProps) {
  const category = getFileCategory(filePath)
  const fileName = getFileName(filePath)
  const currentCase = useAppStore((state) => state.currentCase)
  const setFileTree = useAppStore((state) => state.setFileTree)
  const llmConfig = useAppStore((state) => state.llmConfig)
  const [extractionError, setExtractionError] = useState<string | null>(null)
  const [extractionNotice, setExtractionNotice] = useState<string | null>(null)
  const [extractionNoticeVariant, setExtractionNoticeVariant] = useState<"default" | "warning">("default")
  const [docxFallback, setDocxFallback] = useState(false)
  const [organizedDraftPath, setOrganizedDraftPath] = useState<string | null>()
  const prevFileRef = useRef(filePath)
  if (prevFileRef.current !== filePath) {
    prevFileRef.current = filePath
    if (docxFallback) setDocxFallback(false)
    if (extractionError) setExtractionError(null)
    if (extractionNotice) setExtractionNotice(null)
    if (extractionNoticeVariant !== "default") setExtractionNoticeVariant("default")
  }
  const handleDocxFallback = useCallback(() => setDocxFallback(true), [])
  const { addTask, updateTask, removeTask, getTaskForFile } = useBackgroundTaskStore()
  const activeTask = getTaskForFile(filePath)

  const showExtraction = shouldShowFilePreviewExtraction(filePath, currentCase?.path)
  const showExtractionAction = showExtraction && !hideExtractionAction
  const hasOrganizedDraft = typeof organizedDraftPath === "string"
  const extractionAction = getFilePreviewExtractionAction(hasOrganizedDraft)
  const ocrAvailability = useOcrAvailability()
  const extractionHint = showExtractionAction
    ? getExtractionHint(filePath, ocrAvailability)
    : null
  const disableExtract = activeTask?.status === "running"
  const workspaceStatus = activeTask?.status === "running"
    ? activeTask.progress ?? "正文提取中..."
    : extractionError
      ?? (activeTask?.status === "error" ? activeTask.error : null)
      ?? extractionNotice
      ?? workspaceHeader?.status

  useEffect(() => {
    let cancelled = false

    if (!showExtractionAction || !currentCase) {
      setOrganizedDraftPath(null)
      return () => { cancelled = true }
    }

    setOrganizedDraftPath(undefined)
    const candidatePath = buildDocumentDraftPath(currentCase.path, filePath)
    void fileExists(candidatePath)
      .then((exists) => {
        if (!cancelled) setOrganizedDraftPath(exists ? candidatePath : null)
      })
      .catch(() => {
        if (!cancelled) setOrganizedDraftPath(null)
      })

    return () => { cancelled = true }
  }, [currentCase, filePath, showExtractionAction])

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

  function openGeneratedDraft(path: string, content: string) {
    const appState = useAppStore.getState()
    if (appState.openFileTab(path)) {
      appState.setFileContent(content)
    }
  }

  async function handleOpenOrganizedDraft() {
    if (!organizedDraftPath || getTaskForFile(filePath)?.status === "running") return

    try {
      const content = await readFile(organizedDraftPath)
      openGeneratedDraft(organizedDraftPath, content)
    } catch (error) {
      showErrorToast(error, { operation: "打开整理稿" })
    }
  }

  async function handleExtract() {
    if (getTaskForFile(filePath)?.status === "running") return
    if (!currentCase) {
      const appError = createAppError("MISSING_CONFIG", "未打开案件，无法导出到 drafts\\", {
        hint: "请先在左侧文件树打开一个案件后再试。",
      })
      setExtractionError(`${appError.title}：${appError.detail}（${appError.hint}）`)
      showErrorToast(appError)
      return
    }

    const configError = validateChatLlmConfig(llmConfig)
    if (configError) {
      const appError = createAppError("MISSING_CONFIG", "整理正文前需先完成 LLM 设置。", {
        hint: configError,
      })
      setExtractionError(`${appError.title}：${appError.detail}（${appError.hint}）`)
      showErrorToast(appError)
      return
    }

    const taskId = `extract-${Date.now()}`
    const controller = new AbortController()

    addTask({
      id: taskId,
      taskType: "ocr",
      label: `正文提取 ${getFileName(filePath)}`,
      sourceFilePath: filePath,
      abort: () => controller.abort(),
    })

    setExtractionError(null)
    setExtractionNotice(null)
    setExtractionNoticeVariant("default")

    try {
      updateTask(taskId, {
        progress: "正在准备整理后的文档正文...",
        progressRatio: 0.1,
      })

      const result = await extractAndOrganizeDocument({
        currentCase,
        filePath,
        llmConfig,
        ocrConfig: ocrAvailability.config,
        signal: controller.signal,
        reuseExisting: extractionAction.reuseExisting,
        organizationFailurePolicy: "save-source-fallback",
        onProgress: (message, progress) => updateTask(
          taskId,
          getExtractionTaskProgress(message, progress),
        ),
      })
      if (controller.signal.aborted) {
        removeTask(taskId)
        return
      }

      updateTask(taskId, {
        status: "done",
        progress: result.usedSourceFallback
          ? "正文已提取，已完整保留原文"
          : result.source === "cache-file"
            ? "已打开整理稿"
            : "整理稿已导出到 drafts\\",
        progressRatio: 1,
      })
      const fallbackNotice = result.usedSourceFallback
        ? `OCR/解析已完成，但智能整理未完成（${result.fallbackReason ?? "模型未返回完整结果"}）。已保存完整原文，可从原文件再次点击“提取正文”重试。`
        : null
      setExtractionNotice(fallbackNotice)
      setExtractionNoticeVariant(result.usedSourceFallback ? "warning" : "default")
      const legacySidecarPath = buildLegacyDocumentSidecarPath(filePath)
      if (legacySidecarPath !== result.organizedFilePath) {
        await deleteFile(legacySidecarPath).catch(() => {})
      }

      await refreshCaseTree()
      setOrganizedDraftPath(result.organizedFilePath)
      openGeneratedDraft(result.organizedFilePath, result.organizedMarkdown)

      if (result.usedSourceFallback) {
        showToast(
          `正文已完整提取并保存：${getFileName(result.organizedFilePath)}；智能整理未完成，本次已保留原文。`,
          "warning",
          15_000,
        )
      } else {
        showToast(
          result.source === "cache-file"
            ? `已打开整理稿：${getFileName(result.organizedFilePath)}`
            : `已导出整理稿：${getFileName(result.organizedFilePath)}`,
          "success",
        )
      }
    } catch (error) {
      if (controller.signal.aborted) {
        removeTask(taskId)
        return
      }

      const appError = showErrorToast(error)
      if (!appError) {
        // ABORTED 类已静默
        removeTask(taskId)
        return
      }
      const inlineMessage = appError.hint
        ? `${appError.title}：${appError.detail}（${appError.hint}）`
        : `${appError.title}：${appError.detail}`
      updateTask(taskId, { status: "error", error: inlineMessage })
      setExtractionError(inlineMessage)
    } finally {
      globalThis.setTimeout(() => removeTask(taskId), 5000)
    }
  }

  const workspaceAction = workspaceHeader ? (
    <div className="flex shrink-0 items-center gap-1">
      {showExtractionAction ? (
        <Button unstyled
          variant="ghost"
          type="button"
          onClick={() => void handleExtract()}
          disabled={disableExtract}
          aria-label={extractionAction.label}
          tooltip={extractionAction.label}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-55"
        >
          {activeTask?.status === "running" ? (
            <RefreshCw className="size-3.5 animate-spin" />
          ) : (
            <ScanText className="size-3.5" />
          )}
        </Button>
      ) : null}
      {showExtractionAction && hasOrganizedDraft ? (
        <Button unstyled
          variant="ghost"
          type="button"
          onClick={() => void handleOpenOrganizedDraft()}
          disabled={disableExtract}
          aria-label="查看整理稿"
          tooltip="查看整理稿"
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-55"
        >
          <Eye className="size-3.5" />
        </Button>
      ) : null}
      {workspaceHeader.onOpenInTab ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={workspaceHeader.onOpenInTab}
          className="rounded-full px-2.5"
        >
          <ExternalLink className="size-3.5" />
          在标签页打开
        </Button>
      ) : null}
      <Button unstyled
        variant="ghost"
        type="button"
        onClick={workspaceHeader.onClose}
        aria-label={`关闭 ${fileName}`}
        tooltip="关闭预览"
        className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <X className="size-3.5" />
      </Button>
    </div>
  ) : null

  const workspaceHeaderProps = workspaceHeader ? {
    action: workspaceAction,
    status: workspaceStatus,
    surfaceClassName: workspaceHeader.surfaceClassName
      ?? (flatWorkspaceSurface ? "bg-[#FAF9F5]" : undefined),
    statusVariant: activeTask?.status === "running"
      ? "default" as const
      : extractionError || activeTask?.status === "error"
        ? "error" as const
        : extractionNotice
          ? extractionNoticeVariant
        : workspaceHeader.statusVariant ?? "default" as const,
  } : undefined

  let previewContent: ReactNode

  switch (category) {
    case "image":
      previewContent = (
        <ImagePreview
          filePath={filePath}
          fileName={fileName}
          hidePath={Boolean(workspaceHeader)}
        />
      )
      break
    case "video":
      previewContent = <VideoPreview filePath={filePath} fileName={fileName} />
      break
    case "audio":
      previewContent = <AudioPreview filePath={filePath} fileName={fileName} />
      break
    case "pdf":
      previewContent = (
        <SafePdfPreview
          filePath={filePath}
          fileName={fileName}
          title={fileName}
          flatWorkspaceSurface={flatWorkspaceSurface}
          workspaceHeader={workspaceHeaderProps}
        />
      )
      break
    case "markdown":
      previewContent = (
        <TextPreview
          filePath={filePath}
          content={textContent}
          label="Markdown"
          isMarkdownContent
          hideHeader={hideContentHeader}
        />
      )
      break
    case "code":
      previewContent = <CodePreview filePath={filePath} content={textContent} hideHeader={hideContentHeader} />
      break
    case "data":
      previewContent = <CodePreview filePath={filePath} content={textContent} hideHeader={hideContentHeader} />
      break
    case "text":
      previewContent = (
        <TextPreview
          filePath={filePath}
          content={textContent}
          label="文本"
          hideHeader={hideContentHeader}
        />
      )
      break
    case "document":
      if (!docxFallback && filePath.toLowerCase().endsWith(".docx")) {
        previewContent = (
          <DocxPreview filePath={filePath} fileName={fileName} onFallback={handleDocxFallback} />
        )
      } else {
        previewContent = <BinaryPlaceholder filePath={filePath} fileName={fileName} category={category} />
      }
      break
    default:
      previewContent = <BinaryPlaceholder filePath={filePath} fileName={fileName} category={category} />
      break
  }

  return (
    <div className={cn("flex h-full flex-col", flatWorkspaceSurface && "bg-[#FAF9F5]")}>
      {workspaceHeader && category !== "pdf" ? (
        <WorkspaceFilePreviewHeader
          fileName={fileName}
          {...workspaceHeaderProps}
        />
      ) : null}
      {showExtractionAction && !workspaceHeader ? (
        <div className="space-y-2 border-b px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              onClick={handleExtract}
              variant="outline"
              size="sm"
              disabled={disableExtract || activeTask?.status === "running"}
              aria-label={extractionAction.label}
              tooltip={extractionAction.label}
            >
              {activeTask?.status === "running" ? (
                <RefreshCw className="animate-spin" />
              ) : (
                <ScanText />
              )}
              {extractionAction.label}
            </Button>
            {hasOrganizedDraft ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void handleOpenOrganizedDraft()}
                disabled={disableExtract || activeTask?.status === "running"}
                aria-label="查看整理稿"
                tooltip="查看整理稿"
              >
                <Eye />
                查看整理稿
              </Button>
            ) : null}
            {activeTask?.status === "running" ? (
              <span
                className="min-w-0 max-w-full truncate text-xs text-muted-foreground"
                title={activeTask.progress ?? "正文提取中..."}
              >
                {activeTask.progress ?? "正文提取中..."}
              </span>
            ) : extractionError ? (
              <span className="text-xs text-destructive">{extractionError}</span>
            ) : extractionNotice ? (
              <span className={cn(
                "text-xs",
                extractionNoticeVariant === "warning"
                  ? "text-amber-700 dark:text-amber-400"
                  : "text-muted-foreground",
              )}>
                {extractionNotice}
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">
                {hasOrganizedDraft
                  ? "可直接查看现有整理稿，或重新提取并覆盖该整理稿"
                  : "优先复用已有整理稿；未命中时读取全局正文缓存或提取正文，整理后写入 drafts\\整理稿"}
              </span>
            )}
          </div>
          {activeTask?.status === "running" ? (
            <Progress value={activeTask.progressRatio * 100} className="w-full" />
          ) : activeTask?.status === "error" ? (
            <p className="text-xs text-destructive">{activeTask.error}</p>
          ) : !activeTask && extractionHint ? (
            <p className="text-xs text-muted-foreground">{extractionHint}</p>
          ) : null}
        </div>
      ) : null}
      <div className="min-h-0 flex-1">{previewContent}</div>
    </div>
  )
}

function ImagePreview({
  filePath,
  fileName,
  hidePath = false,
}: {
  filePath: string
  fileName: string
  hidePath?: boolean
}) {
  const src = convertFileSrc(filePath)
  return (
    <div className="flex h-full flex-col p-6">
      {!hidePath ? (
        <div className="mb-4 text-xs text-muted-foreground">{filePath}</div>
      ) : null}
      <div className="flex flex-1 items-center justify-center overflow-auto rounded-lg bg-muted/30">
        <img
          src={src}
          alt={fileName}
          className="max-h-full max-w-full object-contain"
        />
      </div>
    </div>
  )
}

function VideoPreview({ filePath, fileName }: { filePath: string; fileName: string }) {
  const src = convertFileSrc(filePath)
  return (
    <div className="flex h-full flex-col p-6">
      <div className="mb-4 text-xs text-muted-foreground">{filePath}</div>
      <div className="flex flex-1 items-center justify-center overflow-auto rounded-lg bg-black">
        <video
          src={src}
          controls
          className="max-h-full max-w-full"
        >
          <track kind="captions" label={fileName} />
        </video>
      </div>
    </div>
  )
}

function AudioPreview({ filePath, fileName }: { filePath: string; fileName: string }) {
  const src = convertFileSrc(filePath)
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-6">
      <div className="text-xs text-muted-foreground">{filePath}</div>
      <Music className="h-16 w-16 text-muted-foreground/50" />
      <p className="text-sm font-medium">{fileName}</p>
      <audio src={src} controls className="w-full max-w-md">
        <track kind="captions" label={fileName} />
      </audio>
    </div>
  )
}

function CodePreview({
  filePath,
  content,
  hideHeader = false,
}: {
  filePath: string
  content: string
  hideHeader?: boolean
}) {
  const lang = getCodeLanguage(filePath)
  return (
    <div className="h-full overflow-auto p-6">
      {!hideHeader ? (
        <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
          <span>{filePath}</span>
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase">{lang}</span>
        </div>
      ) : null}
      <pre className="whitespace-pre-wrap rounded-lg bg-muted/30 p-4 font-mono text-sm">
        {content}
      </pre>
    </div>
  )
}

function TextPreview({
  filePath,
  content,
  label,
  isMarkdownContent = false,
  hideHeader = false,
}: {
  filePath: string
  content: string
  label: string
  isMarkdownContent?: boolean
  hideHeader?: boolean
}) {
  return (
    <div className="h-full overflow-auto p-6">
      {!hideHeader ? (
        <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
          <span>{filePath}</span>
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase">{label}</span>
        </div>
      ) : null}
      {isMarkdownContent ? (
        <MarkdownContent content={content} />
      ) : (
        <PlainTextContent content={content} />
      )}
    </div>
  )
}

function PlainTextContent({ content }: { content: string }) {
  return (
    <div className="max-w-none text-sm leading-7 text-foreground">
      <p className="whitespace-pre-wrap break-words">{content}</p>
    </div>
  )
}

function BinaryPlaceholder({
  filePath,
  fileName,
  category,
}: {
  filePath: string
  fileName: string
  category: FileCategory
}) {
  const iconMap: Record<string, typeof FileText> = {
    document: FileSpreadsheet,
    unknown: FileQuestion,
    image: ImageIcon,
    video: Film,
  }
  const Icon = iconMap[category] ?? FileQuestion
  const extension = getFileExtension(filePath)
  const legacyHint = isLegacyOfficeExtension(extension)
    ? getLegacyOfficeHint(extension)
    : undefined

  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
      <Icon className="h-16 w-16 text-muted-foreground/30" />
      <div>
        <p className="text-sm font-medium">{fileName}</p>
        <p className="mt-1 text-xs text-muted-foreground">{filePath}</p>
      </div>
      <div className="max-w-sm space-y-2">
        <p className="text-sm text-muted-foreground">
          {legacyHint ? `暂不支持 .${extension} 格式的预览与正文提取` : "该文件类型暂不支持预览"}
        </p>
        {legacyHint ? (
          <p className="text-xs text-muted-foreground/80">{legacyHint}</p>
        ) : null}
      </div>
    </div>
  )
}

function getExtractionHint(filePath: string, availability: OcrAvailability) {
  const extension = getDocumentReadExtension(filePath)

  if (availability.config && availability.message) {
    return availability.message
  }

  if (isImageOcrExtension(extension) && !availability.config) {
    return `${availability.message ?? "请先完成 OCR 设置。"} 图片文件无原生提取能力，若该文件尚无全局缓存，本次无法继续。`
  }

  if (extension === "pdf" && !availability.config) {
    return "无缓存时会先尝试提取 PDF 文字层；扫描件仍需完成 OCR 设置后才能识别正文。"
  }

  if (extension === "docx" && !availability.config) {
    return "无缓存时会直接使用本地 DOCX 解析，不依赖 OCR。"
  }

  return null
}
