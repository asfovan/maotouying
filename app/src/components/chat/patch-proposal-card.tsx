import { useMemo, useState } from "react"
import { AlertTriangle, Check, FilePenLine, RefreshCw, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DiffPreview } from "@/components/chat/diff-preview"
import { applyPendingPatch, usePendingPatchStore } from "@/stores/pending-patch-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import type { ToolCallRecord } from "@/stores/chat-store"
import type { ReviewNote } from "@/lib/text-artifacts"
import type { MessagePart } from "@/lib/message-parts"
import { formatAppErrorDetail, toAppError } from "@/lib/app-error"

interface PatchProposalResult {
  patchId?: string
  path?: string
  relativePath?: string
  replacementsApplied?: number
  replacementsFailed?: Array<{ index: number; reason: string }>
  diffPreview?: string
  diffTotalLines?: number
  diffOmittedLines?: number
  summary?: string
  reviewNotes?: ReviewNote[]
  error?: string
  message?: string
  status?: string
}

interface PatchProposalCardProps {
  toolCall?: ToolCallRecord
  part?: Extract<MessagePart, { type: "patch" }>
  onRegenerate?: () => void
}

function parseResult(result?: string): PatchProposalResult | null {
  if (!result) {
    return null
  }

  try {
    return JSON.parse(result) as PatchProposalResult
  } catch {
    return null
  }
}

function statusBadge(status?: string) {
  switch (status) {
    case "applied":
      return <Badge variant="success" size="xs">已应用</Badge>
    case "rejected":
      return <Badge variant="neutral" size="xs">已拒绝</Badge>
    case "stale":
      return <Badge variant="warning" size="xs">已过期</Badge>
    case "expired":
      return <Badge variant="warning" size="xs">重启后失效</Badge>
    default:
      return <Badge variant="pending" size="xs">待审阅</Badge>
  }
}

export function PatchProposalCard({ toolCall, part, onRegenerate }: PatchProposalCardProps) {
  const result = part
    ? {
        patchId: part.patchId,
        path: part.path,
        relativePath: part.path,
        summary: part.summary,
        status: "pending",
      }
    : parseResult(toolCall?.result)
  const patch = usePendingPatchStore((state) =>
    result?.patchId ? state.patches.find((item) => item.id === result.patchId) : undefined,
  )
  const markRejected = usePendingPatchStore((state) => state.markRejected)
  const [applying, setApplying] = useState(false)
  const error = toolCall?.error || result?.error
  const status = patch?.status ?? (result?.patchId && result.status === "pending" ? "expired" : result?.status)
  const isPending = patch?.status === "pending"
  const reviewNotes = result?.reviewNotes ?? patch?.reviewNotes ?? []
  const failed = result?.replacementsFailed ?? []
  const tooLargeForInlineDiff = (result?.diffTotalLines ?? 0) > 200 || (result?.diffOmittedLines ?? 0) > 0
  const reasons = useMemo(
    () => patch?.replacements.map((replacement, index) => ({
      index,
      reason: replacement.reason,
    })).filter((item) => item.reason) ?? [],
    [patch?.replacements],
  )

  if (toolCall && !toolCall.endedAt) {
    return (
      <div className="rounded-lg border bg-[#EEEEEA] p-3 text-sm dark:bg-muted">
        <div className="flex items-center gap-2 text-muted-foreground">
          <FilePenLine className="h-4 w-4" />
          <span>正在生成文本补丁</span>
        </div>
      </div>
    )
  }

  if (error) {
    const displayError = formatAppErrorDetail(toAppError(result?.message ?? error))
    return (
      <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
        <div className="flex items-center gap-2 font-medium text-destructive">
          <AlertTriangle className="h-4 w-4" />
          <span>文本补丁生成失败</span>
        </div>
        <p className="mt-2 break-words text-muted-foreground">{displayError}</p>
      </div>
    )
  }

  const handleApply = async () => {
    if (!result?.patchId) {
      return
    }

    setApplying(true)
    try {
      const applyResult = await applyPendingPatch(result.patchId)
      if (applyResult.status === "applied") {
        showToast("补丁已应用", "success")
      } else if (applyResult.status === "stale") {
        showToast("文件已被修改，请让 AI 重新生成补丁", "error")
      } else if (applyResult.status === "error") {
        showToast(applyResult.message, "error")
      } else if (applyResult.status === "cancelled") {
        showToast("该补丁已失效或已处理，请重新生成", "warning")
      }
    } catch (error) {
      showErrorToast(error, { operation: "应用补丁" })
    } finally {
      setApplying(false)
    }
  }

  return (
    <div className="space-y-3 rounded-lg border bg-[#EEEEEA] p-3 text-sm shadow-sm dark:bg-muted">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2 font-medium">
            <FilePenLine className="h-4 w-4 text-emphasis" />
            <span>文本补丁</span>
            {statusBadge(status)}
            <Badge variant="muted" size="xs">
              {result?.replacementsApplied ?? patch?.replacements.length ?? 0} 处命中
            </Badge>
          </div>
          {result?.summary ? (
            <p className="text-muted-foreground">{result.summary}</p>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={!isPending || applying || !result?.patchId}
            onClick={() => void handleApply()}
          >
            <Check />
            应用
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={!isPending || !result?.patchId}
            onClick={() => {
              if (result?.patchId) {
                markRejected(result.patchId)
              }
            }}
          >
            <X />
            拒绝
          </Button>
          {onRegenerate ? (
            <Button type="button" variant="ghost" size="xs" onClick={onRegenerate}>
              <RefreshCw />
              重新生成
            </Button>
          ) : null}
        </div>
      </div>

      <p className="break-all rounded-md border border-[#D6D3CC] bg-[#FAF9F5] px-2 py-1 font-mono text-xs text-muted-foreground dark:bg-background">
        {result?.relativePath ?? result?.path ?? "未返回路径"}
      </p>

      {status === "expired" ? (
        <p className="rounded-md bg-amber-500/10 px-2 py-1.5 text-xs text-amber-800 dark:text-amber-300">
          应用重启后完整补丁内容已失效，请点击“重新生成”后再审阅。
        </p>
      ) : null}

      {failed.length ? (
        <div className="rounded-md bg-amber-500/10 px-2 py-1.5 text-xs text-amber-800 dark:text-amber-300">
          {failed.length} 处替换未命中：{failed.map((item) => `#${item.index} ${item.reason}`).join("，")}
        </div>
      ) : null}

      {reviewNotes.length ? (
        <div className="space-y-1 text-xs text-muted-foreground">
          {reviewNotes.map((note, index) => (
            <p key={`${index}-${note.message}`} className="break-words">
              {note.severity}: {note.message}
            </p>
          ))}
        </div>
      ) : null}

      {tooLargeForInlineDiff ? (
        <div className="rounded-md border border-[#D6D3CC] bg-[#FAF9F5] p-2 text-xs text-muted-foreground dark:bg-background">
          <p>
            diff 较大：共 {result?.diffTotalLines ?? 0} 行，已折叠预览。
          </p>
          {reasons.length ? (
            <div className="mt-2 space-y-1">
              {reasons.map((item) => (
                <p key={item.index}>#{item.index}: {item.reason}</p>
              ))}
            </div>
          ) : null}
        </div>
      ) : result?.diffPreview || patch?.diffPreview ? (
        <DiffPreview diff={result?.diffPreview ?? patch?.diffPreview ?? ""} />
      ) : null}
    </div>
  )
}
