import { File, FileText, Image } from "lucide-react"
import { getFileCategory } from "@/lib/file-types"
import { cn } from "@/lib/utils"

interface FileTypeIconProps {
  filePath: string
  className?: string
}

export function FileTypeIcon({ filePath, className }: FileTypeIconProps) {
  const iconClassName = cn("h-3.5 w-3.5 shrink-0", className)
  const category = getFileCategory(filePath)

  if (category === "image") {
    return <Image className={cn(iconClassName, "text-muted-foreground")} />
  }

  if (category === "pdf") {
    return <FileText className={cn(iconClassName, "text-muted-foreground")} />
  }

  if (category === "document") {
    return <FileText className={cn(iconClassName, "text-muted-foreground")} />
  }

  return <File className={cn(iconClassName, "text-muted-foreground")} />
}
