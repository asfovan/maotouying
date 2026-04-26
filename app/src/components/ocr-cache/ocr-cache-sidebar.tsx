import { Loader2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { basename, relativePath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { useOcrCacheStore, type OcrCachePhase } from "@/stores/ocr-cache-store"

function getTargetDirLabel(casePath: string, targetDir: string) {
  const nextRelativePath = relativePath(casePath, targetDir)
  return nextRelativePath ? `${basename(targetDir)}/` : "案件根目录"
}

function getPhaseMeta(phase: OcrCachePhase) {
  switch (phase) {
    case "scanning":
      return { label: "扫描中", variant: "warning" as const }
    case "processing":
      return { label: "整理中", variant: "pending" as const }
    case "done":
      return { label: "已完成", variant: "success" as const }
    case "error":
      return { label: "异常", variant: "destructive" as const }
    case "idle":
    default:
      return { label: "待处理", variant: "muted" as const }
  }
}

export function OcrCacheSidebar() {
  const currentCase = useAppStore((state) => state.currentCase)
  const phase = useOcrCacheStore((state) => state.phase)
  const targetDir = useOcrCacheStore((state) => state.targetDir)
  const totalFiles = useOcrCacheStore((state) => state.totalFiles)
  const incrementalFiles = useOcrCacheStore((state) => state.incrementalFiles)
  const progress = useOcrCacheStore((state) => state.progress)
  const lastMode = useOcrCacheStore((state) => state.lastMode)
  const error = useOcrCacheStore((state) => state.error)

  if (!currentCase) {
    return (
      <div className="flex h-full items-center justify-center px-4 text-center text-sm text-muted-foreground">
        未打开案件
      </div>
    )
  }

  const cachedFiles = Math.max(0, totalFiles - incrementalFiles)
  const attemptedFiles = progress?.done ?? 0
  const failureCount = progress?.failures.length ?? 0
  const successCount = Math.max(0, attemptedFiles - failureCount)
  const phaseMeta = getPhaseMeta(phase)
  const targetDirLabel = getTargetDirLabel(currentCase.path, targetDir || currentCase.path)

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        处理概览
      </div>

      <div className="space-y-3 p-3 text-sm">
        <div className="flex items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2">
          <span className="text-muted-foreground">状态</span>
          <div className="flex items-center gap-2">
            <Badge variant={phaseMeta.variant} size="md">
              {phaseMeta.label}
            </Badge>
            {phase === "scanning" && (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
            )}
          </div>
        </div>

        <div className="rounded-lg border bg-card px-3 py-2">
          <div className="text-muted-foreground">目标目录</div>
          <div className="mt-1 break-all font-medium text-foreground">{targetDirLabel}</div>
        </div>

        <div className="space-y-2 rounded-lg border bg-card px-3 py-2">
          <div className="text-foreground">
            支持文件：<span className="font-medium">{totalFiles}</span>
          </div>
          <div className="text-foreground">
            已缓存：<span className="font-medium">{cachedFiles}</span>
          </div>
          <div className="text-foreground">
            待整理：<span className="font-medium">{incrementalFiles}</span>
          </div>
          <div className="text-foreground">
            本轮成功：<span className="font-medium">{successCount}</span>
          </div>
          <div className="text-foreground">
            本轮失败：<span className="font-medium">{failureCount}</span>
          </div>
          <div className="text-foreground">
            最近模式：<span className="font-medium">{lastMode === "full" ? "全量" : "增量"}</span>
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            {error}
          </div>
        )}
      </div>
    </div>
  )
}
