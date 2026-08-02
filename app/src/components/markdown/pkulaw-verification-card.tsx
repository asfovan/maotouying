import { useState } from "react"
import { ChevronDown, CircleAlert, CircleCheck, CircleX } from "lucide-react"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { openExternalUrl } from "@/lib/open-external-url"
import type {
  PkulawVerificationRecord,
  PkulawVerificationStatus,
} from "@/lib/pkulaw-verification"
import { cn } from "@/lib/utils"

const STATUS_PRESENTATION: Record<PkulawVerificationStatus, {
  label: string
  icon: typeof CircleCheck
  className: string
  iconClassName: string
}> = {
  consistent: {
    label: "语义一致",
    icon: CircleCheck,
    className: "border-emerald-500/55 bg-emerald-500/[0.045]",
    iconClassName: "text-emerald-600 dark:text-emerald-400",
  },
  different: {
    label: "存在差异",
    icon: CircleX,
    className: "border-red-500/55 bg-red-500/[0.045]",
    iconClassName: "text-red-600 dark:text-red-400",
  },
  "citation-only": {
    label: "仅识别到引用",
    icon: CircleAlert,
    className: "border-amber-500/55 bg-amber-500/[0.045]",
    iconClassName: "text-amber-600 dark:text-amber-400",
  },
  "not-found": {
    label: "未匹配到权威法条",
    icon: CircleX,
    className: "border-red-500/55 bg-red-500/[0.045]",
    iconClassName: "text-red-600 dark:text-red-400",
  },
  "evaluation-failed": {
    label: "语义判定未完成",
    icon: CircleAlert,
    className: "border-amber-500/55 bg-amber-500/[0.045]",
    iconClassName: "text-amber-600 dark:text-amber-400",
  },
}

function isLongAuthorityText(value: string) {
  return value.length > 320 || value.split("\n").length > 6
}

function AuthorityText({ value }: { value: string }) {
  const long = isLongAuthorityText(value)
  const [open, setOpen] = useState(!long)
  if (!long) {
    return <p className="whitespace-pre-wrap break-words text-foreground/90">{value}</p>
  }
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="group flex items-center gap-1 text-xs font-medium text-emphasis hover:underline">
        {open ? "收起权威原文" : "展开权威原文"}
        <ChevronDown
          className={cn("size-3.5 transition-transform", open && "rotate-180")}
          aria-hidden="true"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2">
        <p className="whitespace-pre-wrap break-words text-foreground/90">{value}</p>
      </CollapsibleContent>
    </Collapsible>
  )
}

export function PkulawVerificationCard({
  verification,
}: {
  verification: PkulawVerificationRecord
}) {
  const presentation = STATUS_PRESENTATION[verification.status]
  const StatusIcon = presentation.icon
  const showClaimedText = Boolean(
    verification.claimedText
    && (verification.status === "different" || verification.status === "evaluation-failed"),
  )
  const title = `${verification.title} ${verification.articleNumber}`

  return (
    <aside
      data-pkulaw-verification={verification.status}
      className={cn(
        "my-3 rounded-lg border border-dashed px-3.5 py-3 text-sm leading-6",
        presentation.className,
      )}
    >
      <div className="flex min-w-0 items-start gap-2">
        <StatusIcon className={cn("mt-1 size-4 shrink-0", presentation.iconClassName)} aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="font-semibold text-foreground">{presentation.label}</span>
            {verification.sourceUrl ? (
              <a
                href={verification.sourceUrl}
                className="min-w-0 break-words font-medium text-emphasis underline underline-offset-4"
                onClick={(event) => {
                  event.preventDefault()
                  void openExternalUrl(verification.sourceUrl!)
                }}
              >
                {title}
              </a>
            ) : (
              <span className="min-w-0 break-words font-medium text-foreground/90">{title}</span>
            )}
          </div>

          {showClaimedText ? (
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground">文档表述</p>
              <p className="whitespace-pre-wrap break-words text-foreground/90">
                {verification.claimedText}
              </p>
            </div>
          ) : null}

          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">对比说明</p>
            <p className="whitespace-pre-wrap break-words text-foreground/90">{verification.reason}</p>
          </div>

          {verification.originalText ? (
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground">北大法宝权威原文</p>
              <AuthorityText value={verification.originalText} />
            </div>
          ) : null}
        </div>
      </div>
    </aside>
  )
}
