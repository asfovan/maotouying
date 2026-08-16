import { BookOpen, RotateCcw, TriangleAlert } from "lucide-react"
import type { MessagePart } from "@/lib/message-parts"
import {
  countCoveredBytes,
  countCoveredPages,
  formatByteRanges,
  formatPageRanges,
} from "@/lib/document-coverage"
import { formatBytes } from "@/lib/ai-tools/shared/common"
import { getFileName } from "@/lib/path-utils"
import { cn } from "@/lib/utils"

interface DocumentCoverageNoticeProps {
  part: Extract<MessagePart, { type: "document_coverage" }>
}

function formatCoverageLine(
  coverage: Extract<MessagePart, { type: "document_coverage" }>["coverage"][number],
): string {
  const fileName = getFileName(coverage.path) || coverage.path
  const pageRanges = formatPageRanges(coverage.coveredPageRanges)
  const coveredPages = countCoveredPages(coverage.coveredPageRanges)
  const byteRanges = formatByteRanges(coverage.coveredByteRanges)
  const coveredBytes = countCoveredBytes(coverage.coveredByteRanges)
  const rangeText = pageRanges || byteRanges || "尚无已知完整范围"
  const totalText = coverage.totalPages
    ? ` / 共 ${coverage.totalPages} 页`
    : typeof coverage.totalBytes === "number"
      ? ` / 共 ${formatBytes(coverage.totalBytes)}`
      : ""
  const missingText = coverage.missingPages.length > 0
    ? `；缺失 ${coverage.missingPages.length} 页`
    : ""
  const payloadText = coverage.payloadComplete === false ? "；返回正文被截断" : ""
  const coveredText = coveredPages > 0
    ? `（完整 ${coveredPages} 页）`
    : coveredBytes > 0
      ? `（完整 ${formatBytes(coveredBytes)}）`
      : ""
  return `${fileName}：${rangeText}${totalText}${coveredText}${missingText}${payloadText}`
}

/**
 * The point of this line is that the work was *not* redone. Lead with what was
 * reused, and name the OCR pages so a reader can tell reuse from a silent rerun.
 */
function formatReuseLine(
  entry: Extract<MessagePart, { type: "document_coverage" }>["coverage"][number],
): string | null {
  const reuse = entry.reuse
  if (!reuse) return null
  const fileName = getFileName(entry.path) || entry.path
  const parts: string[] = [
    reuse.analysedWindows > 0 || reuse.analysedPages > 0
      ? `沿用已分析 ${reuse.analysedWindows} 段（${reuse.analysedPages} 页）`
      : "此前无已分析进度",
  ]
  if (
    typeof reuse.checkpointHitPages === "number"
    && typeof reuse.requestedPages === "number"
  ) {
    parts.push(`OCR 缓存命中 ${reuse.checkpointHitPages}/${reuse.requestedPages} 页`)
  }
  if (typeof reuse.ocrBatchTasks === "number") {
    parts.push(`新增 OCR 批次 ${reuse.ocrBatchTasks}`)
  }
  return `${fileName}：续跑任务 ${reuse.resumedTaskId}，${parts.join("；")}`
}

export function DocumentCoverageNotice({ part }: DocumentCoverageNoticeProps) {
  const warning = part.coverage.some((entry) => (
    entry.status === "partial"
    || entry.status === "failed"
    || entry.status === "cancelled"
    || entry.missingPages.length > 0
    || entry.payloadComplete === false
  ))
  const reuseLines = part.coverage
    .map(formatReuseLine)
    .filter((line): line is string => line !== null)
  // Nothing is wrong and nothing is missing — the card exists only to record
  // that an earlier run's work was picked up.
  const reuseOnly = !warning && reuseLines.length > 0
  const Icon = warning ? TriangleAlert : reuseOnly ? RotateCcw : BookOpen

  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-5",
        warning
          ? "border-amber-300/70 bg-amber-50/70 text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/20 dark:text-amber-100"
          : "border-border bg-muted/45 text-muted-foreground",
      )}
    >
      <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-medium">
          {warning
            ? "本轮工具提取/分析不完整"
            : reuseOnly
              ? "本轮复用了已有进度"
              : "本轮工具提取/分析范围"}
        </p>
        {reuseLines.map((line) => <p key={line} className="break-words">{line}</p>)}
        {reuseOnly
          ? null
          : part.coverage.map((entry, index) => (
              <p key={`${entry.path}-${index}`} className="break-words">
                {formatCoverageLine(entry)}
              </p>
            ))}
      </div>
    </div>
  )
}
