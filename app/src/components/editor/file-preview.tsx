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
import { getLlmConfigForOcr } from "@/hooks/use-llm-config-for-ocr"
import { showToast } from "@/stores/toast-store"

interface FilePreviewProps {
  filePath: string
  textContent: string
}

export function FilePreview({ filePath, textContent }: FilePreviewProps) {
  const category = getFileCategory(filePath)
  const fileName = getFileName(filePath)
  const [extracted, setExtracted] = useState<DocumentReadResult | null>(null)
  const [extracting, setExtracting] = useState(false)
  const [extractionError, setExtractionError] = useState<string | null>(null)
  const supportsExtraction = isExtractionSupported(filePath)

  async function handleExtract() {
    setExtracting(true)
    setExtractionError(null)

    try {
      const result = await readDocumentAsMarkdown(filePath, getLlmConfigForOcr())
      if (!result.markdown.trim()) {
        throw new Error("提取结果为空")
      }
      setExtracted(result)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setExtractionError(message)
      showToast(message, "error")
    } finally {
      setExtracting(false)
    }
  }

  let previewContent: ReactNode

  if (extracted) {
    previewContent = (
      <TextPreview
        filePath={filePath}
        content={extracted.markdown}
        label="提取文本"
        noteTag={extracted.usedOcr ? "已通过视觉模型提取" : undefined}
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
              disabled={extracting}
            >
              <RefreshCw className={extracting ? "animate-spin" : ""} />
              {extracting ? "提取中..." : extracted ? "重新提取文本" : "提取文本"}
            </Button>
            {extractionError && (
              <span className="text-xs text-destructive">{extractionError}</span>
            )}
          </div>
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
