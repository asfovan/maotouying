import { BookOpen, TriangleAlert } from "lucide-react"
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

export function DocumentCoverageNotice({ part }: DocumentCoverageNoticeProps) {
  const warning = part.coverage.some((entry) => (
    entry.status === "partial"
    || entry.status === "failed"
    || entry.status === "cancelled"
    || entry.missingPages.length > 0
    || entry.payloadComplete === false
  ))
  const Icon = warning ? TriangleAlert : BookOpen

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
        <p className="font-medium">{warning ? "本轮工具提取/分析不完整" : "本轮工具提取/分析范围"}</p>
        {part.coverage.map((entry, index) => (
          <p key={`${entry.path}-${index}`} className="break-words">{formatCoverageLine(entry)}</p>
        ))}
      </div>
    </div>
  )
}
