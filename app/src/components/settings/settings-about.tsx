import { useCallback, useEffect, useMemo, useState } from "react"
import { AlertCircle, CheckCircle2, Download, LoaderCircle, RefreshCw } from "lucide-react"
import ReactMarkdown from "react-markdown"
import remarkBreaks from "remark-breaks"
import remarkGfm from "remark-gfm"
import { openExternalUrl } from "@/lib/open-external-url"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { ScrollArea } from "@/components/ui/scroll-area"
import { currentAppVersion, downloadAndInstall, checkForUpdate } from "@/lib/updater"
import { showErrorToast, showToast } from "@/stores/toast-store"
import { useUpdateStore, type UpdateState } from "@/stores/update-store"
import appLogo from "../../../src-tauri/icons/icon.png"

export function SettingsAboutView() {
  const state = useUpdateStore((s) => s.state)
  const setState = useUpdateStore((s) => s.setState)
  const [version, setVersion] = useState("...")

  useEffect(() => {
    currentAppVersion()
      .then(setVersion)
      .catch(() => setVersion("未知"))
  }, [])

  const busy = state.kind === "checking" || state.kind === "downloading" || state.kind === "installing"

  const runCheck = useCallback(async () => {
    if (busy) {
      return
    }

    setState({ kind: "checking" })
    try {
      const result = await checkForUpdate()
      if (!result) {
        setState({ kind: "up_to_date", checkedAt: Date.now() })
        showToast("已是最新版本", "success")
        return
      }

      setState({ kind: "available", available: result })
      showToast(`发现新版本 ${result.update.version}`, "info")
    } catch (error) {
      const message = formatError(error)
      setState({ kind: "error", message, checkedAt: Date.now() })
      showErrorToast(error, { operation: "检查更新" })
    }
  }, [busy, setState])

  const runInstall = useCallback(async () => {
    if (state.kind !== "available") {
      return
    }

    const { available } = state
    setState({ kind: "downloading", available, downloaded: 0, total: 0 })

    try {
      await downloadAndInstall(available, (downloaded, total) => {
        if (total > 0 && downloaded >= total) {
          setState({ kind: "installing", available })
          return
        }

        setState({ kind: "downloading", available, downloaded, total })
      })
    } catch (error) {
      const message = formatError(error)
      setState({ kind: "error", message, checkedAt: Date.now(), available })
      showErrorToast(error, { operation: "下载" })
    }
  }, [setState, state])

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#FAF9F5]">
      <header className="shrink-0 bg-[#FAF9F5] px-8 pt-8 pb-3">
        <h2 className="text-lg font-semibold">关于与更新</h2>
      </header>

      <ScrollArea
        fadeEdges
        className="min-h-0 flex-1 [--scroll-fade-color:#FAF9F5]"
      >
        <div className="flex min-h-full px-8 py-8">
          <div className="mx-auto my-auto w-full max-w-2xl text-center">
            <div className="flex flex-col items-center">
              <img
                src={appLogo}
                alt="猫头鹰 Logo"
                className="size-24 object-contain"
              />
              <h3 className="mt-5 text-xl font-semibold tracking-tight text-foreground">猫头鹰</h3>
              <p className="mt-1 text-xs text-muted-foreground">ZhenGuo.ai 法律 AI 工作台</p>
              <p className="mt-2 text-[11px] text-muted-foreground/75">版本 {version}</p>
            </div>

            <section className="mx-auto mt-10 w-full max-w-xl space-y-4" aria-label="应用更新">
              <Button
                type="button"
                variant="outline"
                onClick={runCheck}
                disabled={busy}
                className="mx-auto h-10 w-full max-w-[280px] rounded-full border-[#566B5F] bg-transparent text-xs font-normal text-[#566B5F] shadow-none hover:bg-[#EEF1ED] hover:text-[#42564B]"
              >
                {state.kind === "checking" ? (
                  <LoaderCircle className="animate-spin" />
                ) : (
                  <RefreshCw />
                )}
                {state.kind === "checking" ? "正在检查" : "检查更新"}
              </Button>

              <UpdateStatus state={state} onCheck={runCheck} onInstall={runInstall} />
            </section>

            <p className="mt-10 text-[11px] text-muted-foreground/60">
              © 2026 ZhenGuo.ai · 猫头鹰
            </p>
          </div>
        </div>
      </ScrollArea>
    </div>
  )
}

interface UpdateStatusProps {
  state: UpdateState
  onCheck: () => void
  onInstall: () => void
}

function UpdateStatus({ state, onCheck, onInstall }: UpdateStatusProps) {
  switch (state.kind) {
    case "idle":
      return (
        <div className="px-3 py-1 text-[11px] text-muted-foreground">
          尚未检查更新。
        </div>
      )
    case "checking":
      return (
        <div className="flex items-center justify-center gap-2 px-3 py-1 text-[11px] text-muted-foreground">
          <LoaderCircle className="size-3.5 animate-spin" />
          <span>正在连接更新服务器...</span>
        </div>
      )
    case "up_to_date":
      return (
        <div className="rounded-[16px] bg-[#EEF5F0] px-4 py-3 text-left text-xs text-[#287D46]">
          <div className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="size-4" />
            <span>已是最新版本</span>
          </div>
          <p className="mt-1 text-[11px] text-[#287D46]/75">
            上次检查：{formatDateTime(state.checkedAt)}
          </p>
        </div>
      )
    case "available":
      return (
        <AvailableUpdatePanel state={state} onInstall={onInstall} />
      )
    case "downloading":
      return (
        <DownloadingPanel state={state} />
      )
    case "installing":
      return (
        <div className="rounded-[16px] bg-[#EEEEEA] p-4 text-left text-xs">
          <div className="flex items-center gap-2 font-medium">
            <LoaderCircle className="size-4 animate-spin text-[#566B5F]" />
            <span>正在安装，请勿关闭应用...</span>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            安装完成后应用会自动重启。
          </p>
        </div>
      )
    case "error":
      return (
        <div className="space-y-3 rounded-[16px] bg-[#FBF4F3] p-4 text-left text-xs">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-[#9B514A]" />
            <div className="min-w-0">
              <p className="font-medium text-[#85433D]">检查失败</p>
              <p className="mt-1 break-words text-muted-foreground">{state.message}</p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                上次检查：{formatDateTime(state.checkedAt)}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="bg-[#FAF9F5] text-[11px] font-normal text-[#85433D] hover:bg-[#F6E9E7] hover:text-[#85433D]"
            onClick={onCheck}
          >
            <RefreshCw />
            重试
          </Button>
        </div>
      )
  }
}

interface AvailableUpdatePanelProps {
  state: Extract<UpdateState, { kind: "available" }>
  onInstall: () => void
}

function AvailableUpdatePanel({ state, onInstall }: AvailableUpdatePanelProps) {
  const { update } = state.available

  return (
    <div className="space-y-4 rounded-[18px] bg-[#EEEEEA] p-4 text-left">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-medium">新版本 {update.version} 已发布</p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            发布时间：{formatReleaseDate(update.date)}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          className="shrink-0 bg-[#566B5F] text-[11px] font-normal text-white hover:bg-[#495C52]"
          onClick={onInstall}
        >
          <Download />
          立即下载并重启
        </Button>
      </div>
      <ReleaseNotes body={update.body} />
    </div>
  )
}

interface DownloadingPanelProps {
  state: Extract<UpdateState, { kind: "downloading" }>
}

function DownloadingPanel({ state }: DownloadingPanelProps) {
  const progress = useMemo(() => (
    state.total > 0 ? Math.min(100, (state.downloaded / state.total) * 100) : 0
  ), [state.downloaded, state.total])

  return (
    <div className="space-y-3 rounded-[18px] bg-[#EEEEEA] p-4 text-left text-xs">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="font-medium">正在下载更新</p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {formatDownloadSize(state.downloaded, state.total)}
          </p>
        </div>
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
          {Math.round(progress)}%
        </span>
      </div>
      <Progress value={progress} />
    </div>
  )
}

function ReleaseNotes({ body }: { body?: string }) {
  const content = body?.trim()

  if (!content) {
    return (
      <div className="rounded-[14px] bg-[#FAF9F5] px-3 py-4 text-xs text-muted-foreground">
        本次更新未提供 release notes。
      </div>
    )
  }

  return (
    <div className="rounded-[14px] bg-[#FAF9F5] p-4">
      <div className="max-w-none text-xs leading-6 text-foreground">
        <ReactMarkdown
          remarkPlugins={[remarkGfm, remarkBreaks]}
          components={{
            h1: ({ children, ...props }) => (
              <h1 className="mt-4 border-b pb-2 text-xl font-semibold first:mt-0" {...props}>
                {children}
              </h1>
            ),
            h2: ({ children, ...props }) => (
              <h2 className="mt-4 border-b pb-2 text-lg font-semibold first:mt-0" {...props}>
                {children}
              </h2>
            ),
            h3: ({ children, ...props }) => (
              <h3 className="mt-3 text-base font-semibold first:mt-0" {...props}>
                {children}
              </h3>
            ),
            p: ({ children, ...props }) => (
              <p className="whitespace-pre-wrap break-words" {...props}>
                {children}
              </p>
            ),
            ul: ({ children, ...props }) => (
              <ul className="list-disc space-y-1 pl-5" {...props}>
                {children}
              </ul>
            ),
            ol: ({ children, ...props }) => (
              <ol className="list-decimal space-y-1 pl-5" {...props}>
                {children}
              </ol>
            ),
            li: ({ children, ...props }) => (
              <li className="pl-1" {...props}>
                {children}
              </li>
            ),
            a: ({ children, href, ...props }) => (
              <a
                className="text-emphasis underline underline-offset-4"
                href={href}
                onClick={(event) => {
                  event.preventDefault()
                  if (href) void openExternalUrl(href)
                }}
                {...props}
              >
                {children}
              </a>
            ),
            code: ({ children, className, ...props }) => (
              <code
                className={
                  className ?? "rounded bg-muted px-1.5 py-0.5 font-mono text-[0.9em]"
                }
                {...props}
              >
                {children}
              </code>
            ),
            pre: ({ children, ...props }) => (
              <pre className="overflow-x-auto rounded-md bg-muted/70 p-3 font-mono text-xs leading-6" {...props}>
                {children}
              </pre>
            ),
          }}
        >
          {content}
        </ReactMarkdown>
      </div>
    </div>
  )
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function formatDateTime(value: number): string {
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value))
}

function formatReleaseDate(value?: string): string {
  if (!value) {
    return "未提供"
  }

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return value
  }

  return formatDateTime(date.getTime())
}

function formatDownloadSize(downloaded: number, total: number): string {
  if (total > 0) {
    return `${formatMB(downloaded)} MB / ${formatMB(total)} MB`
  }

  return `${formatMB(downloaded)} MB / 未知大小`
}

function formatMB(bytes: number): string {
  return (bytes / 1024 / 1024).toFixed(1)
}
