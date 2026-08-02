import { ChevronDown, Link2, Loader2, Scale, ShieldCheck, X } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type {
  PkulawDocumentAction,
} from "@/lib/pkulaw-document-actions"

export function PkulawMarkdownActions({
  disabled = false,
  runningAction,
  status,
  onCancel,
  onRun,
}: {
  disabled?: boolean
  runningAction: PkulawDocumentAction | null
  status: string
  onCancel: () => void
  onRun: (
    action: PkulawDocumentAction,
  ) => void | Promise<void>
}) {
  const running = runningAction !== null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        type="button"
        disabled={disabled}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-input bg-background px-2.5 text-xs font-medium text-[#686862] outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
        aria-label="北大法宝文档工具"
      >
        {running ? <Loader2 className="size-3.5 animate-spin" /> : <Scale className="size-3.5" />}
        北大法宝
        <ChevronDown className="size-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {running ? (
          <>
            <DropdownMenuLabel className="line-clamp-2 leading-5">{status || "正在处理..."}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onCancel}>
              <X className="size-4" />
              取消当前处理
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <DropdownMenuItem onClick={() => void onRun("adjust_provisions")}>
              <ShieldCheck className="size-4" />
              <span>
                <span className="block">修正生成幻觉</span>
                <span className="block text-xs text-muted-foreground">校验并修正文中的法条引用</span>
              </span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void onRun("get_linked_content")}>
              <Link2 className="size-4" />
              <span>
                <span className="block">法宝超链</span>
                <span className="block text-xs text-muted-foreground">为法规和条号添加权威链接</span>
              </span>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
