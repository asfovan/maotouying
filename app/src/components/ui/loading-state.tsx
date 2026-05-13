import { Loader2 } from "lucide-react"
import { cn } from "@/lib/utils"

interface LoadingStateProps {
  text?: string
  className?: string
}

export function LoadingState({ text = "加载中...", className }: LoadingStateProps) {
  return (
    <div
      className={cn(
        "flex min-h-48 items-center justify-center text-sm text-muted-foreground",
        className,
      )}
    >
      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
      <span>{text}</span>
    </div>
  )
}
