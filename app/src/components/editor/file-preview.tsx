import { useState, type ReactNode } from "react"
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
import { getFileName } from "@/lib/path-utils"
import { MarkdownContent } from "@/components/markdown/markdown-content"
import { Button } from "@/components/ui/button"
import { readDocumentAsMarkdown, type DocumentReadResult } from "@/commands/documents"
import { listDirectory, writeFile } from "@/commands/fs"
import { useOcrAvailability, type OcrAvailability } from "@/hooks/use-llm-config-for-ocr"
import {
  buildDocumentSidecarPath,
  rewriteExtractedDocumentToMarkdown,
} from "@/lib/document-sidecar"
import { useAppStore } from "@/stores/app-store"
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
  const setSelectedFile = useAppStore((state) => state.setSelectedFile)
  const setFileContent = useAppStore((state) => state.setFileContent)
  const [extracted, setExtracted] = useState<DocumentReadResult | null>(null)
  const [extracting, setExtracting] = useState(false)
  const [operationPhase, setOperationPhase] = useState<"extracting" | "rewriting" | null>(null)
  const [extractionError, setExtractionError] = useState<string | null>(null)
  const [extractionProgress, setExtractionProgress] = useState<string | null>(null)
  const [sidecarPath, setSidecarPath] = useState<string | null>(null)
  const [sidecarError, setSidecarError] = useState<string | null>(null)
  const supportsExtraction = isExtractionSupported(filePath)
  const ocrAvailability = useOcrAvailability()
  const extractionHint = supportsExtraction
    ? getExtractionHint(filePath, ocrAvailability)
    : null
  const extractionWarning = extracted
    ? getDocumentWarningText(extracted.warnings)
    : null
  const disableExtract = extracting || (category === "image" && !ocrAvailability.config)

  async function handleExtract() {
    let extractedResult: DocumentReadResult | null = null

    setExtracting(true)
    setOperationPhase("extracting")
    setExtractionError(null)
    setExtractionProgress(null)
    setSidecarPath(null)
    setSidecarError(null)

    try {
      const result = await readDocumentAsMarkdown(filePath, ocrAvailability.config, {
        onProgress: (progress) => {
          setExtractionProgress(progress.message)
        },
      })
      if (!result.markdown.trim()) {
        throw new Error("提取结果为空")
      }
      extractedResult = result
      setExtracted(result)

      const targetSidecarPath = buildDocumentSidecarPath(filePath)
      setOperationPhase("rewriting")
      const rewrittenMarkdown = await rewriteExtractedDocumentToMarkdown({
        config: llmConfig,
        filePath,
        extractedContent: result.markdown,
        onProgress: (message) => {
          setExtractionProgress(message)
        },
      })
      await writeFile(targetSidecarPath, rewrittenMarkdown)
      setSidecarPath(targetSidecarPath)
      setFileContent(rewrittenMarkdown)
      setSelectedFile(targetSidecarPath)

      if (currentCase) {
        try {
          const tree = await listDirectory(currentCase.path)
          setFileTree(tree)
        } catch (refreshError) {
          console.error("Failed to refresh file tree after writing sidecar markdown:", refreshError)
        }
      }

      showToast(`已自动更新 ${getFileName(targetSidecarPath)}`, "success")
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (extractedResult) {
        setSidecarError(message)
        showToast(`提取成功，但自动生成 MD 失败：${message}`, "error")
      } else {
        setExtractionError(message)
        showToast(message, "error")
      }
    } finally {
      setExtracting(false)
      setOperationPhase(null)
      setExtractionProgress(null)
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
        previewContent = <TextPreview filePath={filePath} content={textContent} label="PDF 提取文本" />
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
        previewContent = textContent && !textContent.startsWith("[Document:")
          ? <TextPreview filePath={filePath} content={textContent} label="文档提取文本" />
          : <BinaryPlaceholder filePath={filePath} fileName={fileName} category={category} />
        break
      default:
        previewContent = <BinaryPlaceholder filePath={filePath} fileName={fileName} category={category} />
        break
    }
  }

  return (
    <div className="flex h-full flex-col">
      {supportsExtraction && (
        <div className="border-b px-6 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              onClick={handleExtract}
              variant="outline"
              size="sm"
              disabled={disableExtract}
            >
              <RefreshCw className={extracting ? "animate-spin" : ""} />
              {getExtractButtonLabel(filePath, operationPhase, Boolean(extracted))}
            </Button>
            {extractionError ? (
              <span className="text-xs text-destructive">{extractionError}</span>
            ) : null}
          </div>
          {extractionHint ? (
            <p className="text-xs text-muted-foreground">{extractionHint}</p>
          ) : null}
          {extracting && extractionProgress ? (
            <p className="text-xs text-muted-foreground">{extractionProgress}</p>
          ) : null}
          {extractionWarning ? (
            <p className="text-xs text-amber-700 dark:text-amber-300">{extractionWarning}</p>
          ) : null}
          {sidecarPath ? (
            <p className="text-xs text-emerald-700 dark:text-emerald-300">
              已自动维护旁路 Markdown：{getFileName(sidecarPath)}
            </p>
          ) : null}
          {sidecarError ? (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              自动生成 MD 失败：{sidecarError}
            </p>
          ) : null}
          {!extractionWarning && extracted?.usedOcr ? (
            <p className="text-xs text-emerald-700 dark:text-emerald-300">
              本次提取已通过 GLM-OCR 完成。
            </p>
          ) : null}
          {!extractionWarning && extracted && !extracted.usedOcr && category === "pdf" ? (
            <p className="text-xs text-muted-foreground">
              本次 PDF 直接提取了文字层，未调用 OCR 引擎。
            </p>
          ) : null}
          {!extractionWarning && extracted && !extracted.usedOcr && category === "document" ? (
            <p className="text-xs text-muted-foreground">
              本次 DOCX 继续走结构化解析，未调用 OCR 引擎。
            </p>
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
  operationPhase: "extracting" | "rewriting" | null,
  hasExtracted: boolean,
) {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? ""
  const action = ext === "jpg" || ext === "jpeg" || ext === "png" ? "OCR" : "提取文本"

  if (operationPhase === "rewriting") {
    return "整理中..."
  }

  if (operationPhase === "extracting") {
    return action === "OCR" ? "OCR 中..." : "提取中..."
  }

  if (hasExtracted) {
    return action === "OCR" ? "重新 OCR" : `重新${action}`
  }

  return action
}

function getExtractionHint(filePath: string, availability: OcrAvailability) {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? ""

  if (ext === "jpg" || ext === "jpeg" || ext === "png") {
    if (!availability.config) {
      return availability.message ?? "当前未启用 OCR 引擎，图片无法 OCR。"
    }
    return joinHint("图片会直接调用 GLM-OCR API，随后自动整理并保存同目录 MD。", availability.message)
  }

  if (ext === "pdf") {
    if (!availability.config) {
      return joinHint("会先检查 PDF 文字层；若提取成功，会自动整理并保存同目录 MD。", availability.message)
    }
    return joinHint("会先检查 PDF 文字层；扫描 PDF 会自动切换到 GLM-OCR，并保存同目录 MD。", availability.message)
  }

  if (ext === "docx") {
    return "DOCX 仅走结构化正文解析；提取成功后会自动整理并保存同目录 MD。"
  }

  return null
}

function getDocumentWarningText(warnings: string[]) {
  if (warnings.includes("ocr_timeout")) {
    return "OCR 请求超时，当前未返回结果。"
  }

  return null
}

function getExtractionNoteTag(result: DocumentReadResult) {
  if (result.usedOcr) {
    return "GLM-OCR"
  }

  if (result.warnings.includes("ocr_timeout")) {
    return "OCR 超时"
  }

  return undefined
}

function joinHint(primary: string, detail?: string) {
  if (!detail) {
    return primary
  }

  return `${primary} ${detail}`
}
