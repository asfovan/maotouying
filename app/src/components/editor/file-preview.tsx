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
  ScanText,
} from "lucide-react"
import { getFileCategory, getCodeLanguage } from "@/lib/file-types"
import type { FileCategory } from "@/lib/file-types"
import { DocxPreview } from "@/components/editor/docx-preview"
import { getFileName } from "@/lib/path-utils"
import { MarkdownContent } from "@/components/markdown/markdown-content"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { deleteFile, fileExists, listDirectory, writeFile } from "@/commands/fs"
import { useOcrAvailability, type OcrAvailability } from "@/hooks/use-llm-config-for-ocr"
import { getDocumentReadExtension, isImageOcrExtension } from "@/lib/document-read-strategy"
import { buildLegacyDocumentSidecarPath, buildOcrDraftPath } from "@/lib/ocr-draft"
import { readCaseDocumentText } from "@/lib/document-text"
import { useAppStore } from "@/stores/app-store"
import { useBackgroundTaskStore } from "@/stores/background-task-store"
import { showToast } from "@/stores/toast-store"

interface FilePreviewProps {
  filePath: string
  textContent: string
  hideContentHeader?: boolean
}

export function FilePreview({ filePath, textContent, hideContentHeader = false }: FilePreviewProps) {
  const category = getFileCategory(filePath)
  const fileName = getFileName(filePath)
  const currentCase = useAppStore((state) => state.currentCase)
  const setFileTree = useAppStore((state) => state.setFileTree)
  const [extractionError, setExtractionError] = useState<string | null>(null)
  const [docxFallback, setDocxFallback] = useState(false)
  const prevFileRef = useRef(filePath)
  if (prevFileRef.current !== filePath) {
    prevFileRef.current = filePath
    if (docxFallback) setDocxFallback(false)
  }
  const handleDocxFallback = useCallback(() => setDocxFallback(true), [])
  const { addTask, updateTask, removeTask, getTaskForFile } = useBackgroundTaskStore()
  const activeTask = getTaskForFile(filePath)

  const supportsExtraction = isExtractionSupported(filePath)
  const ocrAvailability = useOcrAvailability()
  const extractionHint = supportsExtraction
    ? getExtractionHint(filePath, ocrAvailability)
    : null
  const disableExtract = activeTask?.status === "running"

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

  async function resolveTargetDraftPath(sourcePath: string) {
    if (!currentCase) {
      throw new Error("未打开案件，无法导出到 drafts\\")
    }

    for (let duplicateIndex = 0; duplicateIndex < 100; duplicateIndex += 1) {
      const candidate = buildOcrDraftPath(currentCase.path, sourcePath, duplicateIndex)
      if (!(await fileExists(candidate))) {
        return candidate
      }
    }

    throw new Error("drafts/ 中同名草稿过多，请清理后重试。")
  }

  function openGeneratedDraft(path: string, content: string) {
    const appState = useAppStore.getState()
    appState.setSelectedFile(path)
    appState.setFileContent(content)
  }

  async function handleExtract() {
    if (getTaskForFile(filePath)?.status === "running") return
    if (!currentCase) {
      const message = "未打开案件，无法导出到 drafts\\"
      setExtractionError(message)
      showToast(message, "error")
      return
    }

    const taskId = `ocr-${Date.now()}`
    const controller = new AbortController()

    addTask({
      id: taskId,
      taskType: "ocr",
      label: `正文提取 ${getFileName(filePath)}`,
      sourceFilePath: filePath,
      abort: () => controller.abort(),
    })

    setExtractionError(null)

    try {
      updateTask(taskId, {
        progress: "正在读取全局缓存...",
        progressRatio: 0.1,
      })

      const draftResult = await readCaseDocumentText({
        casePath: currentCase.path,
        absoluteFilePath: filePath,
        ocrConfig: ocrAvailability.config,
        owner: "file-preview",
        bumpDataVersion: true,
        onCacheMiss: () => {
          updateTask(taskId, {
            progress: "未命中缓存，开始提取正文...",
            progressRatio: 0.2,
          })
        },
        onProgress: (progress) => {
          updateTask(taskId, { progress: progress.message })
        },
      })
      if (controller.signal.aborted) {
        removeTask(taskId)
        return
      }

      if (draftResult.source === "cache") {
        updateTask(taskId, {
          progress: "已命中全局缓存，正在导出到 drafts\\...",
          progressRatio: 0.7,
        })
      }
      const draftContent = draftResult.text

      if (controller.signal.aborted) {
        removeTask(taskId)
        return
      }

      const targetDraftPath = await resolveTargetDraftPath(filePath)
      updateTask(taskId, {
        progress: "正在写入 OCR 草稿...",
        progressRatio: 0.9,
      })
      await writeFile(targetDraftPath, draftContent)
      await deleteFile(buildLegacyDocumentSidecarPath(filePath)).catch(() => {})
      updateTask(taskId, {
        status: "done",
        progress: "OCR 草稿已导出到 drafts\\",
        progressRatio: 1,
      })

      await refreshCaseTree()
      openGeneratedDraft(targetDraftPath, draftContent)

      showToast(`已导出 OCR 草稿：${getFileName(targetDraftPath)}`, "success")
    } catch (error) {
      if (controller.signal.aborted) {
        removeTask(taskId)
        return
      }

      const message = error instanceof Error ? error.message : String(error)
      updateTask(taskId, { status: "error", error: message })
      setExtractionError(message)
      showToast(message, "error")
    } finally {
      globalThis.setTimeout(() => removeTask(taskId), 5000)
    }
  }

  let previewContent: ReactNode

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
    <div className="flex h-full flex-col">
      {supportsExtraction && (
        <div className="space-y-2 border-b px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              onClick={handleExtract}
              variant="outline"
              size="sm"
              disabled={disableExtract || activeTask?.status === "running"}
            >
              {activeTask?.status === "running" ? (
                <RefreshCw className="animate-spin" />
              ) : (
                <ScanText />
              )}
              {getExtractButtonLabel()}
            </Button>
            {activeTask?.status === "running" ? (
              <span className="text-xs text-muted-foreground">{activeTask.progress ?? "正文提取中..."}</span>
            ) : extractionError ? (
              <span className="text-xs text-destructive">{extractionError}</span>
            ) : (
              <span className="text-xs text-muted-foreground">
                优先读取全局正文缓存；未命中时按文件类型自动选择原生解析或 OCR，完成后导出到 drafts\OCR-文件名.md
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
          <p className="text-xs text-muted-foreground/60">点击上方"OCR 处理"按钮可读取或生成正文缓存</p>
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

function getExtractButtonLabel() {
  return "提取正文"
}

function getExtractionHint(filePath: string, availability: OcrAvailability) {
  const extension = getDocumentReadExtension(filePath)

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
