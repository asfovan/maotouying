import { File, FileSpreadsheet, FileText, Folder, Image, Presentation } from "lucide-react"
import { cn } from "@/lib/utils"
import { getFileExtension } from "@/lib/path-utils"

interface FileTypeIconProps {
  filePath: string
  /** 目录没有扩展名可依据，需要调用方显式告知。 */
  isDirectory?: boolean
  className?: string
}

export type FileTypeIconKind =
  | "pdf"
  | "word"
  | "spreadsheet"
  | "presentation"
  | "image"
  | "generic"

const IMAGE_EXTENSIONS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "tiff", "tif", "avif", "heic", "heif",
])
const WORD_EXTENSIONS = new Set(["doc", "docx", "odt", "rtf", "pages"])
const SPREADSHEET_EXTENSIONS = new Set(["xls", "xlsx", "ods", "numbers", "csv", "tsv"])
const PRESENTATION_EXTENSIONS = new Set(["ppt", "pptx", "odp", "key"])

export function getFileTypeIconKind(filePath: string): FileTypeIconKind {
  const extension = getFileExtension(filePath)
  if (extension === "pdf") return "pdf"
  if (WORD_EXTENSIONS.has(extension)) return "word"
  if (SPREADSHEET_EXTENSIONS.has(extension)) return "spreadsheet"
  if (PRESENTATION_EXTENSIONS.has(extension)) return "presentation"
  if (IMAGE_EXTENSIONS.has(extension)) return "image"
  return "generic"
}

export function FileTypeIcon({ filePath, isDirectory = false, className }: FileTypeIconProps) {
  const iconClassName = cn("h-3.5 w-3.5 shrink-0", className)

  if (isDirectory) {
    return <Folder className={cn(iconClassName, "text-amber-600 dark:text-amber-400")} />
  }

  const kind = getFileTypeIconKind(filePath)

  if (kind === "pdf") {
    return <FileText className={cn(iconClassName, "text-red-600 dark:text-red-400")} />
  }

  if (kind === "word") {
    return <FileText className={cn(iconClassName, "text-blue-600 dark:text-blue-400")} />
  }

  if (kind === "spreadsheet") {
    return <FileSpreadsheet className={cn(iconClassName, "text-emerald-600 dark:text-emerald-400")} />
  }

  if (kind === "presentation") {
    return <Presentation className={cn(iconClassName, "text-orange-600 dark:text-orange-400")} />
  }

  if (kind === "image") {
    return <Image className={cn(iconClassName, "text-teal-600 dark:text-teal-400")} />
  }

  return <File className={cn(iconClassName, "text-muted-foreground")} />
}
