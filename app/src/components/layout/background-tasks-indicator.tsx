import { useEffect, useState } from "react"
import { ChevronDown, Loader2, Square } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import { cn } from "@/lib/utils"
import { useBackgroundTaskStore, type BackgroundTask } from "@/stores/background-task-store"

function formatElapsed(ms: number) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes === 0) return `${seconds} 秒`
  return `${minutes} 分 ${seconds} 秒`
}

function TaskSummary({ task, now }: { task: BackgroundTask; now: number }) {
  return (
    <>
      <TruncatedTextTooltip
        text={task.label}
        className="block min-w-0 text-xs font-medium text-foreground"
        tooltipClassName="max-w-xs"
        side="right"
        align="start"
      />
      {task.progress ? (
        <TruncatedTextTooltip
          text={task.progress}
          className="mt-0.5 block min-w-0 text-[11px] text-muted-foreground"
          tooltipClassName="max-w-xs"
          side="right"
          align="start"
        />
      ) : null}
      <div className="mt-0.5 text-[10px] text-muted-foreground">
        已耗时 {formatElapsed(now - task.startedAt)}
      </div>
    </>
  )
}

export function BackgroundTasksIndicator({ collapsed }: { collapsed: boolean }) {
  const tasks = useBackgroundTaskStore((state) => state.tasks)
  const [now, setNow] = useState(Date.now())
  const [expanded, setExpanded] = useState(true)
  const running = tasks.filter((task) => task.status === "running")

  useEffect(() => {
    if (running.length === 0) {
      return
    }

    const id = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(id)
  }, [running.length])

  if (running.length === 0) return null

  if (collapsed) {
    const firstOpenTask = running.find((task) => task.open)
    return (
      <div className="flex h-10 shrink-0 items-center justify-center">
        <Tooltip>
          <TooltipTrigger
            onClick={() => firstOpenTask?.open?.()}
            className="relative flex size-10 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground"
            aria-label={`${running.length} 个后台任务运行中`}
          >
            <Loader2 className="size-5 animate-spin" />
            {running.length > 1 ? (
              <span className="absolute right-0.5 top-0.5 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] text-primary-foreground">
                {running.length}
              </span>
            ) : null}
          </TooltipTrigger>
          <TooltipContent side="right">{running.length} 个后台任务运行中</TooltipContent>
        </Tooltip>
      </div>
    )
  }

  return (
    <Collapsible
      open={expanded}
      onOpenChange={setExpanded}
      className="mb-1 w-full shrink-0 rounded-md border border-[#E4DDD1] bg-[#F2EEE6] p-1 dark:border-border dark:bg-muted"
    >
      <CollapsibleTrigger className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-muted-foreground transition-colors hover:text-foreground">
        <Loader2 className="size-3.5 shrink-0 animate-spin" />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">后台任务</span>
        <span className="text-[10px] tabular-nums">{running.length}</span>
        <ChevronDown
          className={cn("size-3.5 shrink-0 transition-transform", expanded && "rotate-180")}
        />
      </CollapsibleTrigger>

      <CollapsibleContent>
        <div className="max-h-52 space-y-1 overflow-y-auto px-1 pb-1 pt-0.5">
          {running.map((task) => {
            const summary = <TaskSummary task={task} now={now} />
            return (
              <div
                key={task.id}
                className="flex min-w-0 items-center gap-1 rounded-lg bg-white/45 px-2 py-2 dark:bg-background/25"
              >
                {task.open ? (
                  <Button
                    unstyled
                    type="button"
                    onClick={task.open}
                    className="min-w-0 flex-1 text-left"
                  >
                    {summary}
                  </Button>
                ) : (
                  <div className="min-w-0 flex-1">{summary}</div>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="ml-auto shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  onClick={task.abort}
                  aria-label={`停止${task.label}`}
                  tooltip={`停止${task.label}`}
                  tooltipSide="left"
                >
                  <Square className="size-3 fill-current" />
                </Button>
              </div>
            )
          })}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
