import { useState, type ReactNode } from "react"
import { ArrowDown, CircleHelp, Link2, Loader2, Scale, ShieldCheck, TextSelect, X } from "lucide-react"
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
  onCaptureSelection,
}: {
  disabled?: boolean
  runningAction: PkulawDocumentAction | null
  status: string
  onCancel: () => void
  onRun: (
    action: PkulawDocumentAction,
  ) => void | Promise<void>
  onCaptureSelection?: () => void
}) {
  const [helpTopic, setHelpTopic] = useState<PkulawDocumentAction | null>(null)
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
              onPointerDown={onCaptureSelection}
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
              <div className="group/verify relative rounded-md hover:bg-accent focus-within:bg-accent" role="presentation">
                <DropdownMenuItem
                  className="min-w-0 pr-9 focus:bg-transparent group-hover/verify:bg-transparent"
                  onClick={() => void onRun("verify_provisions")}
                >
                  <ShieldCheck className="size-4" />
                  <span className="min-w-0 flex-1">
                    <span className="block">法条校验</span>
                    <span className="block truncate text-xs text-muted-foreground">核对法条引用并标注一致性</span>
                  </span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="absolute top-1/2 right-1 size-6 -translate-y-1/2 justify-center bg-transparent p-0 text-muted-foreground focus:bg-transparent focus:text-foreground group-hover/verify:text-foreground"
                  aria-label="了解法条校验"
                  onClick={() => setHelpTopic("verify_provisions")}
                >
                  <CircleHelp className="size-4" />
                </DropdownMenuItem>
              </div>
              <div className="group/linked relative rounded-md hover:bg-accent focus-within:bg-accent" role="presentation">
                <DropdownMenuItem
                  className="min-w-0 pr-9 focus:bg-transparent group-hover/linked:bg-transparent"
                  onClick={() => void onRun("get_linked_content")}
                >
                  <Link2 className="size-4" />
                  <span className="min-w-0 flex-1">
                    <span className="block">生成法条链接</span>
                    <span className="block truncate text-xs text-muted-foreground">为法规名称和条号添加权威链接</span>
                  </span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="absolute top-1/2 right-1 size-6 -translate-y-1/2 justify-center bg-transparent p-0 text-muted-foreground focus:bg-transparent focus:text-foreground group-hover/linked:text-foreground"
                  aria-label="了解生成法条链接"
                  onClick={() => setHelpTopic("get_linked_content")}
                >
                  <CircleHelp className="size-4" />
                </DropdownMenuItem>
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuLabel className="flex items-start gap-2 whitespace-normal py-2 text-[11px] font-normal leading-5 text-muted-foreground">
                  <TextSelect className="mt-0.5 size-3.5 shrink-0" />
                  可先选中文档片段，再执行法条校验或生成法条链接；未选中时处理全文。
                </DropdownMenuLabel>
              </DropdownMenuGroup>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={helpTopic !== null} onOpenChange={(open) => { if (!open) setHelpTopic(null) }}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>{helpTopic === "verify_provisions" ? "法条校验如何工作" : "生成法条链接如何工作"}</DialogTitle>
            <DialogDescription className="leading-6">
              {helpTopic === "verify_provisions"
                ? "系统会先从全文或选中片段中提取法规名称、条号与引用内容，再查询北大法宝权威原文进行对照。任务会在后台持续运行，切换页面不会中断。"
                : "当全文或选中片段中包含明确的法规名称和条号时，系统会将可识别的引用转换为指向北大法宝权威原文的 Markdown 链接；未识别到可转换内容时，不会生成重复文档。"}
            </DialogDescription>
          </DialogHeader>
          {helpTopic === "verify_provisions" ? (
            <DialogBody className="space-y-3 px-0.5 pb-0.5">
              <div className="grid gap-2 sm:grid-cols-3">
                <section className="rounded-lg bg-muted/60 p-3">
                  <p className="text-xs font-medium">1. 识别引用</p>
                  <p className="mt-1 text-[11px] leading-5 text-muted-foreground">提取法规名称、具体条号以及文中的引用表述。</p>
                </section>
                <section className="rounded-lg bg-muted/60 p-3">
                  <p className="text-xs font-medium">2. 查询原文</p>
                  <p className="mt-1 text-[11px] leading-5 text-muted-foreground">逐条查询北大法宝，取得权威法条原文与来源链接。</p>
                </section>
                <section className="rounded-lg bg-muted/60 p-3">
                  <p className="text-xs font-medium">3. 标注结果</p>
                  <p className="mt-1 text-[11px] leading-5 text-muted-foreground">在对应段落下方显示一致、有差异或未匹配的校验卡片。</p>
                </section>
              </div>
              <p className="rounded-lg border border-dashed border-border px-3 py-2 text-[11px] leading-5 text-muted-foreground">
                只想核对局部内容时，可先在预览页选中文字，再点击浮动的“法条校验”。校验卡片会直接写回当前 Markdown，不会新建文件或保存历史版本。
              </p>
            </DialogBody>
          ) : (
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
              <p className="rounded-lg border border-dashed border-border px-3 py-2 text-[11px] leading-5 text-muted-foreground">
                只需处理局部内容时，可先在预览页选中文字，再点击浮动的“生成链接”。转换结果会直接写回当前 Markdown，不会新建文件或保存历史版本。
              </p>
            </DialogBody>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
