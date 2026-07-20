import { Button } from "@/components/ui/button"
import { useEffect, useState } from "react"
import { Loader2, X } from "lucide-react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import { useBackgroundTaskStore } from "@/stores/background-task-store"

function formatElapsed(ms: number) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes === 0) return `${seconds} 秒`
  return `${minutes} 分 ${seconds} 秒`
}

export function BackgroundTasksIndicator() {
  const tasks = useBackgroundTaskStore((state) => state.tasks)
  const removeTask = useBackgroundTaskStore((state) => state.removeTask)
  const [now, setNow] = useState(Date.now())
  const running = tasks.filter((task) => task.status === "running")

  useEffect(() => {
    if (running.length === 0) {
      return
    }

    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [running.length])

  if (running.length === 0) return null
  const firstOpenTask = running.find((task) => task.open)

  return (
    <Tooltip>
      <TooltipTrigger
        onClick={() => firstOpenTask?.open?.()}
        className="relative flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
        aria-label={`${running.length} 个后台任务运行中`}
      >
        <Loader2 className="h-5 w-5 animate-spin" />
        {running.length > 1 ? (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[10px] text-primary-foreground">
            {running.length}
          </span>
        ) : null}
      </TooltipTrigger>
      <TooltipContent side="right" className="w-72 max-w-[calc(100vw-4rem)]">
        <div className="min-w-0 space-y-2">
          <p className="text-xs font-medium">后台任务</p>
          {running.map((task) => (
            <div key={task.id} className="flex min-w-0 items-start gap-2 text-xs">
              <div className="min-w-0 flex-1">
                <TruncatedTextTooltip
                  text={task.label}
                  className="font-medium text-background"
                  tooltipClassName="max-w-xs"
                  side="bottom"
                  align="start"
                />
                {task.progress ? (
                  <TruncatedTextTooltip
                    text={task.progress}
                    className="text-muted-foreground"
                    tooltipClassName="max-w-xs"
                    side="bottom"
                    align="start"
                  />
                ) : null}
                <div className="text-muted-foreground">
                  已耗时 {formatElapsed(now - task.startedAt)}
                </div>
              </div>
              <Button unstyled
                variant="ghost"
                type="button"
                onClick={() => {
                  task.abort()
                  removeTask(task.id)
                }}
                className="shrink-0 text-muted-foreground transition-colors hover:text-destructive"
                aria-label="取消"
              >
                <X className="h-3 w-3" />
              </Button>
            </div>
          ))}
        </div>
      </TooltipContent>
    </Tooltip>
  )
}
