import { useState } from "react"
import { CircleAlert, CircleCheck, Search, Files } from "lucide-react"
import { Button } from "@/components/ui/button"
import { buildFolderSkillExecutionAddon } from "@/lib/folder-skill-plan"
import type { MessagePart } from "@/lib/message-parts"
import { useChatSend } from "@/lib/use-chat-send"
import { useChatStore, type SkillExecutionMeta } from "@/stores/chat-store"

export function FolderSkillCoverageCard({
  part,
  messageId,
  skillMeta,
}: {
  part: Extract<MessagePart, { type: "folder_skill_coverage" }>
  messageId: string
  skillMeta?: SkillExecutionMeta
}) {
  const { sendMessage } = useChatSend()
  const [continuing, setContinuing] = useState(false)
  const isStreaming = useChatStore((state) => state.isStreaming)
  const coverage = part.coverage
  const complete = coverage.status === "completed" && (
    coverage.mode === "retrieval" || coverage.completeCoverage
  )
  const Icon = coverage.mode === "retrieval" ? Search : Files

  function clearContinuation(reason?: string) {
    useChatStore.getState().updateMessageParts(messageId, (parts) => (parts ?? []).map((candidate) => {
      if (
        candidate.type !== "folder_skill_coverage"
        || candidate.coverage.taskId !== coverage.taskId
      ) {
        return candidate
      }
      return {
        ...candidate,
        coverage: reason
          ? { ...candidate.coverage, status: "partial", pauseReason: reason }
          : candidate.coverage,
        continuation: undefined,
      }
    }))
  }

  async function continueTask() {
    if (!part.continuation || !skillMeta) {
      return
    }
    setContinuing(true)
    const plan = {
      ...part.continuation.plan,
      userConfirmedSkipped: true,
    }
    try {
      await sendMessage(plan.instruction, {
        displayContent: `继续处理「${skillMeta.skillName ?? "文件夹技能"}」`,
        mentionedFiles: [{
          title: plan.targetDirectory.split("/").pop() || "文件夹",
          path: plan.targetDirectory,
          kind: "directory",
        }],
        skillMeta: {
          ...skillMeta,
          folderPlan: plan,
          folderCoverage: coverage,
        },
        systemAddon: buildFolderSkillExecutionAddon(
          skillMeta.systemAddon ?? "",
          plan,
          part.continuation.taskId,
        ),
      })
      clearContinuation()
    } finally {
      setContinuing(false)
    }
  }

  return (
    <div className="rounded-xl border bg-[#EEEEEA] p-3 text-xs dark:bg-muted">
      <div className="flex items-start gap-2">
        <div className="mt-0.5 rounded-md bg-[#FAF9F5] p-1.5 text-muted-foreground dark:bg-background">
          <Icon className="size-4" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium text-foreground">{coverage.label}</p>
            <span className={complete ? "text-emerald-700" : "text-amber-700"}>
              {complete ? "已完成" : coverage.status === "paused" ? "已暂停" : "部分结果"}
            </span>
          </div>
          <p className="mt-1 text-muted-foreground">
            {part.plan.strategyReason}
          </p>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 min-[560px]:grid-cols-5">
        {[
          ["总数", coverage.total],
          ["完成", coverage.completed],
          ["失败", coverage.failed],
          ["跳过", coverage.skipped],
          ["待处理", coverage.pending],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-[#D6D3CC] bg-[#FAF9F5] px-2 py-1.5 dark:bg-background">
            <p className="text-muted-foreground">{label}</p>
            <p className="mt-0.5 text-sm font-medium text-foreground">{value}</p>
          </div>
        ))}
      </div>

      {coverage.pauseReason ? (
        <div className="mt-3 flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-amber-900">
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <p>{coverage.pauseReason}</p>
        </div>
      ) : complete ? (
        <div className="mt-3 flex gap-2 text-emerald-700">
          <CircleCheck className="size-3.5 shrink-0" aria-hidden="true" />
          <p>
            {coverage.mode === "comprehensive"
              ? "已满足全面模式完成条件。"
              : "相关材料分析已结束；该结果不代表完整覆盖全部材料。"}
          </p>
        </div>
      ) : null}

      {part.continuation ? (
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => clearContinuation("用户选择基于当前结果结束，未继续处理变化后的范围。")}
            disabled={continuing || isStreaming}
          >
            基于当前结果结束
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void continueTask()}
            disabled={continuing || isStreaming || !skillMeta}
          >
            {continuing ? "正在继续..." : "继续处理"}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
