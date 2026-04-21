import { useState, useRef, useCallback, type ReactNode } from "react"
import { convertFileSrc } from "@tauri-apps/api/core"
import {
  FileText,
  Image as ImageIcon,
  Film,
  Music,
  FileSpreadsheet,
  FileQuestion,
  RefreshCw,
} from "lucide-react"
import { getFileCategory, getCodeLanguage } from "@/lib/file-types"
import type { FileCategory } from "@/lib/file-types"
import { DocxPreview } from "@/components/editor/docx-preview"
import { getFileName } from "@/lib/path-utils"
import { MarkdownContent } from "@/components/markdown/markdown-content"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { readDocumentAsMarkdown, type DocumentReadResult } from "@/commands/documents"
import { listDirectory, writeFile } from "@/commands/fs"
import { useOcrAvailability, type OcrAvailability } from "@/hooks/use-llm-config-for-ocr"
import {
  buildDocumentSidecarPath,
  buildRawExtractionSidecar,
  rewriteExtractedDocumentToMarkdown,
  DOCUMENT_MARKDOWN_RAW_HEADER,
} from "@/lib/document-sidecar"
import { useAppStore } from "@/stores/app-store"
import { useBackgroundTaskStore, type BackgroundTask } from "@/stores/background-task-store"
import { showToast } from "@/stores/toast-store"

interface FilePreviewProps {
  filePath: string
  textContent: string
}

export function FilePreview({ filePath, textContent }: FilePreviewProps) {
  const category = getFileCategory(filePath)
  const fileName = getFileName(filePath)
  const currentCase = useAppStore((state) => state.currentCase)
  const llmConfig = useAppStore((state) => state.llmConfig)
  const setFileTree = useAppStore((state) => state.setFileTree)
  const [extracted, setExtracted] = useState<DocumentReadResult | null>(null)
  const [extractionError, setExtractionError] = useState<string | null>(null)
  const [docxFallback, setDocxFallback] = useState(false)
  const prevFileRef = useRef(filePath)
  if (prevFileRef.current !== filePath) {
    prevFileRef.current = filePath
    if (docxFallback) setDocxFallback(false)
  }
  const handleDocxFallback = useCallback(() => setDocxFallback(true), [])
  const rewriteAbortRef = useRef<AbortController | null>(null)
  const { addTask, updateTask, removeTask, getTaskForFile } = useBackgroundTaskStore()
  const activeTask = getTaskForFile(filePath)

  const isRawSidecar = category === "markdown" && textContent.startsWith(DOCUMENT_MARKDOWN_RAW_HEADER)
  const supportsExtraction = isExtractionSupported(filePath)
  const ocrAvailability = useOcrAvailability()
  const extractionHint = supportsExtraction
    ? getExtractionHint(filePath, ocrAvailability)
    : null
  const disableExtract = activeTask?.status === "running" || (category === "image" && !ocrAvailability.config)

  async function handleExtract() {
    if (getTaskForFile(filePath)?.status === "running") return

    const taskId = `extract-${Date.now()}`
    const controller = new AbortController()
    const targetSidecarPath = buildDocumentSidecarPath(filePath)
    const isImage = ["jpg", "jpeg", "png"].includes(
      filePath.split(".").pop()?.toLowerCase() ?? "",
    )

    rewriteAbortRef.current = controller
    addTask({
      id: taskId,
      taskType: "extract",
      label: `${isImage ? "识别" : "提取"} ${getFileName(filePath)}`,
      sourceFilePath: filePath,
      abort: () => controller.abort(),
    })

    let extractedResult: DocumentReadResult | null = null
    setExtractionError(null)

    try {
      updateTask(taskId, {
        progress: isImage ? "识别中..." : "提取中...",
        progressRatio: 0,
      })

      const result = await readDocumentAsMarkdown(filePath, ocrAvailability.config, {
        onProgress: (progress) => {
          updateTask(taskId, { progress: progress.message })
        },
      })
      if (!result.markdown.trim()) {
        throw new Error("提取结果为空")
      }
      extractedResult = result
      setExtracted(result)

      await writeFile(targetSidecarPath, buildRawExtractionSidecar(result.markdown))

      if (currentCase) {
        try {
          const tree = await listDirectory(currentCase.path)
          setFileTree(tree)
        } catch {
          // Non-fatal.
        }
      }

      if (controller.signal.aborted) {
        removeTask(taskId)
        return
      }

      const rewrittenMarkdown = await rewriteExtractedDocumentToMarkdown({
        config: llmConfig,
        filePath,
        extractedContent: result.markdown,
        signal: controller.signal,
        onProgress: (message, ratio) => {
          updateTask(taskId, { progress: message, progressRatio: 0.2 + ratio * 0.75 })
        },
      })

      if (controller.signal.aborted) {
        removeTask(taskId)
        return
      }

      await writeFile(targetSidecarPath, rewrittenMarkdown)
      updateTask(taskId, { status: "done", progressRatio: 1 })

      if (currentCase) {
        try {
          const tree = await listDirectory(currentCase.path)
          setFileTree(tree)
        } catch {
          // Non-fatal.
        }
      }

      showToast(`已完成整理，已保存：${getFileName(targetSidecarPath)}`, "success")
    } catch (error) {
      if (controller.signal.aborted) {
        removeTask(taskId)
        return
      }

      const message = error instanceof Error ? error.message : String(error)
      if (extractedResult) {
        updateTask(taskId, { status: "error", error: `提取成功，整理失败：${message}` })
        showToast(`提取成功，但整理失败：${message}`, "error")
      } else {
        updateTask(taskId, { status: "error", error: message })
        setExtractionError(message)
        showToast(message, "error")
      }
    } finally {
      if (rewriteAbortRef.current === controller) {
        rewriteAbortRef.current = null
      }
      globalThis.setTimeout(() => removeTask(taskId), 5000)
    }
  }

  async function handlePolishRawSidecar() {
    const rawContent = textContent.replace(DOCUMENT_MARKDOWN_RAW_HEADER, "").trim()
    if (!rawContent) return
    if (getTaskForFile(filePath)?.status === "running") return

    const taskId = `polish-${Date.now()}`
    const controller = new AbortController()
    rewriteAbortRef.current = controller

    addTask({
      id: taskId,
      taskType: "polish",
      label: `整理 ${getFileName(filePath)}`,
      sourceFilePath: filePath,
      abort: () => controller.abort(),
    })

    try {
      const rewrittenMarkdown = await rewriteExtractedDocumentToMarkdown({
        config: llmConfig,
        filePath,
        extractedContent: rawContent,
        signal: controller.signal,
        onProgress: (message, ratio) => {
          updateTask(taskId, { progress: message, progressRatio: ratio })
        },
      })

      if (controller.signal.aborted) {
        removeTask(taskId)
        return
      }

      await writeFile(filePath, rewrittenMarkdown)
      updateTask(taskId, { status: "done", progressRatio: 1 })

      const appState = useAppStore.getState()
      if (appState.selectedFile === filePath) {
        appState.setFileContent(rewrittenMarkdown)
      }

      showToast(`整理完成：${getFileName(filePath)}`, "success")
    } catch (error) {
      if (controller.signal.aborted) {
        removeTask(taskId)
        return
      }

      const message = error instanceof Error ? error.message : String(error)
      updateTask(taskId, { status: "error", error: message })
      showToast(`整理失败：${message}`, "error")
    } finally {
      if (rewriteAbortRef.current === controller) {
        rewriteAbortRef.current = null
      }
      globalThis.setTimeout(() => removeTask(taskId), 5000)
    }
  }

  let previewContent: ReactNode

  if (extracted) {
    previewContent = (
      <TextPreview
        filePath={filePath}
        content={extracted.markdown}
        label="提取文本"
        noteTag={getExtractionNoteTag(extracted)}
        isMarkdownContent
      />
    )
  } else {
    switch (category) {
      case "image":
        previewContent = <ImagePreview filePath={filePath} fileName={fileName} />
        break
      case "video":
        previewContent = <VideoPreview filePath={filePath} fileName={fileName} />
        break
      case "audio":
        previewContent = <AudioPreview filePath={filePath} fileName={fileName} />
        break
      case "pdf":
        previewContent = <PdfNativePreview filePath={filePath} fileName={fileName} />
        break
      case "markdown":
        previewContent = <TextPreview filePath={filePath} content={textContent} label="Markdown" isMarkdownContent />
        break
      case "code":
        previewContent = <CodePreview filePath={filePath} content={textContent} />
        break
      case "data":
        previewContent = <CodePreview filePath={filePath} content={textContent} />
        break
      case "text":
        previewContent = <TextPreview filePath={filePath} content={textContent} label="文本" />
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
  }

  return (
    <div className="flex h-full flex-col">
      {isRawSidecar && (
        <div className="space-y-2 border-b px-4 py-2.5">
          <div className="flex items-center gap-3">
            <Button
              onClick={handlePolishRawSidecar}
              variant="outline"
              size="sm"
              disabled={activeTask?.status === "running"}
            >
              <RefreshCw className={activeTask?.status === "running" ? "animate-spin" : ""} />
              {activeTask?.status === "running" ? "整理中..." : "整理文档"}
            </Button>
            {activeTask?.status === "running" && activeTask.progress ? (
              <span className="text-xs text-muted-foreground">{activeTask.progress}</span>
            ) : null}
          </div>
          {activeTask?.status === "running" ? (
            <Progress value={activeTask.progressRatio * 100} className="w-full" />
          ) : activeTask?.status === "error" ? (
            <p className="text-xs text-destructive">{activeTask.error}</p>
          ) : (
            <p className="text-xs text-muted-foreground">已识别原始内容，点击整理为规范格式</p>
          )}
        </div>
      )}
      {supportsExtraction && (
        <div className="space-y-2 border-b px-4 py-2.5">
          <div className="flex items-center gap-3">
            <Button
              onClick={handleExtract}
              variant="outline"
              size="sm"
              disabled={disableExtract || activeTask?.status === "running"}
            >
              <RefreshCw className={activeTask?.status === "running" ? "animate-spin" : ""} />
              {getExtractButtonLabel(filePath, activeTask, Boolean(extracted))}
            </Button>
            {activeTask?.status === "running" && activeTask.progress ? (
              <span className="text-xs text-muted-foreground">{activeTask.progress}</span>
            ) : extractionError ? (
              <span className="text-xs text-destructive">{extractionError}</span>
            ) : null}
          </div>
          {activeTask?.status === "running" ? (
            <Progress value={activeTask.progressRatio * 100} className="w-full" />
          ) : activeTask?.status === "error" ? (
            <p className="text-xs text-destructive">{activeTask.error}</p>
          ) : !extracted && !activeTask && extractionHint ? (
            <p className="text-xs text-muted-foreground">{extractionHint}</p>
          ) : null}
        </div>
      )}
      <div className="min-h-0 flex-1">{previewContent}</div>
    </div>
  )
}

function ImagePreview({ filePath, fileName }: { filePath: string; fileName: string }) {
  const src = convertFileSrc(filePath)
  return (
    <div className="flex h-full flex-col p-6">
      <div className="mb-4 text-xs text-muted-foreground">{filePath}</div>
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

function CodePreview({ filePath, content }: { filePath: string; content: string }) {
  const lang = getCodeLanguage(filePath)
  return (
    <div className="h-full overflow-auto p-6">
      <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
        <span>{filePath}</span>
        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase">{lang}</span>
      </div>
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
  noteTag,
  isMarkdownContent = false,
}: {
  filePath: string
  content: string
  label: string
  noteTag?: string
  isMarkdownContent?: boolean
}) {
  return (
    <div className="h-full overflow-auto p-6">
      <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
        <span>{filePath}</span>
        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase">{label}</span>
        {noteTag ? (
          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">
            {noteTag}
          </span>
        ) : null}
      </div>
      <MarkdownContent content={content} preserveSoftBreaks={!isMarkdownContent} />
    </div>
  )
}

function PdfNativePreview({ filePath, fileName }: { filePath: string; fileName: string }) {
  const src = convertFileSrc(filePath)
  return (
    <div className="flex h-full flex-col">
      <object
        data={src}
        type="application/pdf"
        className="flex-1 w-full"
        title={fileName}
      >
        <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
          <FileText className="h-12 w-12 text-muted-foreground/30" />
          <p className="text-sm font-medium">{fileName}</p>
          <p className="text-sm text-muted-foreground">浏览器无法内嵌预览此 PDF</p>
          <p className="text-xs text-muted-foreground/60">点击上方"提取文本"按钮可读取正文</p>
        </div>
      </object>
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

  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
      <Icon className="h-16 w-16 text-muted-foreground/30" />
      <div>
        <p className="text-sm font-medium">{fileName}</p>
        <p className="mt-1 text-xs text-muted-foreground">{filePath}</p>
      </div>
      <p className="text-sm text-muted-foreground">
        该文件类型暂不支持预览
      </p>
    </div>
  )
}

function isExtractionSupported(filePath: string) {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? ""
  return ["pdf", "docx", "jpg", "jpeg", "png"].includes(ext)
}

function getExtractButtonLabel(
  filePath: string,
  task: BackgroundTask | undefined,
  hasExtracted: boolean,
) {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? ""
  const isImage = ext === "jpg" || ext === "jpeg" || ext === "png"

  if (task?.status === "running") {
    return task.progressRatio < 0.2
      ? isImage ? "识别中..." : "提取中..."
      : "整理中..."
  }
  if (hasExtracted) return isImage ? "重新识别" : "重新提取"

  return isImage ? "识别文字" : "提取文本"
}

function getExtractionHint(filePath: string, availability: OcrAvailability) {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? ""

  if (ext === "jpg" || ext === "jpeg" || ext === "png") {
    if (!availability.config) {
      return availability.message ?? "请先在设置中配置文字识别功能，方可读取图片内容。"
    }
    return null
  }

  if (ext === "pdf" && !availability.config) {
    return "扫描版 PDF 可能无法读取正文，建议在设置中配置文字识别功能。"
  }

  return null
}

function getDocumentWarningText(warnings: string[]) {
  if (warnings.includes("ocr_timeout")) {
    return "识别超时，请重试。"
  }

  return null
}

function getExtractionNoteTag(result: DocumentReadResult) {
  if (result.warnings.includes("ocr_timeout")) {
    return "识别超时"
  }
  return undefined
}
