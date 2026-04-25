import { Loader2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { relativePath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { useOcrCacheStore, type OcrCachePhase } from "@/stores/ocr-cache-store"

function getTargetDirLabel(casePath: string, targetDir: string) {
  const nextRelativePath = relativePath(casePath, targetDir)
  return nextRelativePath ? `${nextRelativePath}/` : "根目录"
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
  const currentFile = progress?.currentFile ?? ""
  const phaseMeta = getPhaseMeta(phase)
  const targetDirLabel = getTargetDirLabel(currentCase.path, targetDir || currentCase.path)

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        缓存信息
      </div>

      <div className="space-y-4 p-4 text-sm">
        <div className="rounded-xl border bg-card p-3">
          <div className="text-xs text-muted-foreground">当前状态</div>
          <div className="mt-2 flex items-center gap-2">
            <Badge variant={phaseMeta.variant} size="md">
              {phaseMeta.label}
            </Badge>
            {phase === "scanning" && (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
            )}
          </div>
        </div>

        <div>
          <div className="text-xs text-muted-foreground">目标目录</div>
          <div className="mt-1 break-all font-medium text-foreground">{targetDirLabel}</div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl border bg-card p-3">
            <div className="text-xs text-muted-foreground">支持文件</div>
            <div className="mt-2 text-xl font-semibold text-foreground">{totalFiles}</div>
          </div>
          <div className="rounded-xl border bg-card p-3">
            <div className="text-xs text-muted-foreground">已缓存</div>
            <div className="mt-2 text-xl font-semibold text-foreground">{cachedFiles}</div>
          </div>
          <div className="rounded-xl border bg-card p-3">
            <div className="text-xs text-muted-foreground">待整理</div>
            <div className="mt-2 text-xl font-semibold text-foreground">{incrementalFiles}</div>
          </div>
          <div className="rounded-xl border bg-card p-3">
            <div className="text-xs text-muted-foreground">最近模式</div>
            <div className="mt-2 text-base font-semibold text-foreground">
              {lastMode === "full" ? "全量" : "增量"}
            </div>
          </div>
        </div>

        <div className="space-y-3 rounded-xl border bg-card p-3">
          <div>
            <div className="text-xs text-muted-foreground">本轮成功</div>
            <div className="mt-1 font-medium text-foreground">{successCount}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">本轮失败</div>
            <div className="mt-1 font-medium text-foreground">{failureCount}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">当前文件</div>
            <div className="mt-1 break-all text-foreground">{currentFile || "—"}</div>
          </div>
        </div>

        <div className="rounded-xl border bg-card p-3">
          <div className="text-xs text-muted-foreground">缓存规则</div>
          <div className="mt-1 text-foreground">`.zhenguo/ocr/相对路径.txt`</div>
        </div>

        {error && (
          <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            {error}
          </div>
        )}
      </div>
    </div>
  )
}
