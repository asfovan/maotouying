import { useState, type ReactNode } from "react"
import { ArrowDown, CircleHelp, Link2, Loader2, Scale, ShieldCheck, X } from "lucide-react"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { openExternalUrl } from "@/lib/open-external-url"
import type {
  PkulawDocumentAction,
} from "@/lib/pkulaw-document-actions"

const PKULAW_LINK_HELP_SOURCE = "根据《中华人民共和国长江保护法》第九十三条和《中华人民共和国民法典》第一千一百六十八条、第一千二百三十五条的规定，张某山等人应在各自参与非法采砂数量范围内承担连带赔偿长江生态环境损害的民事责任。"

function PkulawHelpLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="font-medium text-emphasis underline decoration-current underline-offset-2 hover:text-foreground"
      onClick={(event) => {
        event.preventDefault()
        void openExternalUrl(href)
      }}
    >
      {children}
    </a>
  )
}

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
  const [linkHelpOpen, setLinkHelpOpen] = useState(false)
  const running = runningAction !== null
  return (
    <>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger render={<span className="inline-flex" />}>
            <DropdownMenuTrigger
              type="button"
              disabled={disabled}
              className="inline-flex size-7 items-center justify-center rounded-lg border border-transparent bg-transparent text-[#686862] outline-none transition-colors hover:bg-surface-hover hover:text-foreground aria-expanded:bg-transparent aria-expanded:hover:bg-transparent data-popup-open:bg-transparent data-popup-open:hover:bg-transparent focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
              aria-label="北大法宝"
            >
              {running ? <Loader2 className="size-3.5 animate-spin" /> : <Scale className="size-3.5" />}
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom">北大法宝</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="w-64">
          {running ? (
            <>
              <DropdownMenuGroup>
                <DropdownMenuLabel className="line-clamp-2 leading-5">{status || "正在处理..."}</DropdownMenuLabel>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={onCancel}>
                <X className="size-4" />
                取消当前处理
              </DropdownMenuItem>
            </>
          ) : (
            <>
              <DropdownMenuItem onClick={() => void onRun("verify_provisions")}>
                <ShieldCheck className="size-4" />
                <span>
                  <span className="block">修正生成幻觉</span>
                  <span className="block text-xs text-muted-foreground">校验文中的法条引用并标注结果</span>
                </span>
              </DropdownMenuItem>
              <div className="group/linked relative rounded-md hover:bg-accent focus-within:bg-accent" role="presentation">
                <DropdownMenuItem
                  className="min-w-0 pr-9 focus:bg-transparent group-hover/linked:bg-transparent"
                  onClick={() => void onRun("get_linked_content")}
                >
                  <Link2 className="size-4" />
                  <span className="min-w-0 flex-1">
                    <span className="block">法宝超链</span>
                    <span className="block truncate text-xs text-muted-foreground">为法规和条号添加权威链接</span>
                  </span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="absolute top-1/2 right-1 size-6 -translate-y-1/2 justify-center bg-transparent p-0 text-muted-foreground focus:bg-transparent focus:text-foreground group-hover/linked:text-foreground"
                  aria-label="了解法宝超链"
                  onClick={() => setLinkHelpOpen(true)}
                >
                  <CircleHelp className="size-4" />
                </DropdownMenuItem>
              </div>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={linkHelpOpen} onOpenChange={setLinkHelpOpen}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>法宝超链如何工作</DialogTitle>
            <DialogDescription className="leading-6">
              当文档中包含明确的法规名称和条号时，法宝超链会将可识别的引用转换为指向北大法宝权威原文的 Markdown 链接；未识别到可转换内容时，不会生成重复文档。
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3 px-0.5 pb-0.5">
            <section className="space-y-1.5">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="font-medium">处理前</span>
                <span className="text-muted-foreground">普通法规引用</span>
              </div>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/60 p-3 font-sans text-xs leading-6 text-foreground">{PKULAW_LINK_HELP_SOURCE}</pre>
            </section>

            <div className="flex items-center justify-center gap-2 py-0.5 text-[11px] text-muted-foreground">
              <ArrowDown className="size-3.5" aria-hidden="true" />
              自动识别法规名称与具体条号
            </div>

            <section className="space-y-1.5">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="font-medium">处理后</span>
                <span className="text-muted-foreground">可点击的北大法宝权威链接</span>
              </div>
              <p className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/60 p-3 text-xs leading-6 text-foreground">
                {"根据《"}
                <PkulawHelpLink href="https://www.pkulaw.com/chl/adf90c0b432f8858bdfb.html">
                  中华人民共和国长江保护法
                </PkulawHelpLink>
                {"》第"}
                <PkulawHelpLink href="https://www.pkulaw.com/chl/adf90c0b432f8858bdfb.html?tiao=93#tiao_93">
                  九十三条
                </PkulawHelpLink>
                {"和《"}
                <PkulawHelpLink href="https://www.pkulaw.com/chl/aa00daaeb5a4fe4ebdfb.html">
                  中华人民共和国民法典
                </PkulawHelpLink>
                {"》第"}
                <PkulawHelpLink href="https://www.pkulaw.com/chl/aa00daaeb5a4fe4ebdfb.html?tiao=1168#tiao_1168">
                  一千一百六十八条
                </PkulawHelpLink>
                {"、第"}
                <PkulawHelpLink href="https://www.pkulaw.com/chl/aa00daaeb5a4fe4ebdfb.html?tiao=1235#tiao_1235">
                  一千二百三十五条
                </PkulawHelpLink>
                {"的规定，张某山等人应在各自参与非法采砂数量范围内承担连带赔偿长江生态环境损害的民事责任。"}
              </p>
            </section>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  )
}
