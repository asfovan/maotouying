import { useCallback, useEffect, useMemo } from "react"
import { AlertCircle, Download, LoaderCircle, RefreshCw } from "lucide-react"
import ReactMarkdown from "react-markdown"
import remarkBreaks from "remark-breaks"
import { openExternalUrl } from "@/lib/open-external-url"
import remarkGfm from "remark-gfm"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { downloadAndInstall, type AvailableUpdate } from "@/lib/updater"
import { useUpdateStore, type UpdateState } from "@/stores/update-store"

export function MandatoryUpdateDialog() {
  const state = useUpdateStore((s) => s.state)
  const setState = useUpdateStore((s) => s.setState)
  const activeAvailable = useMemo(() => getMandatoryAvailable(state), [state])
  const active = Boolean(activeAvailable)

  useEffect(() => {
    if (!active) {
      return
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault()
        event.stopPropagation()
      }
    }

    window.addEventListener("keydown", handleKeyDown, true)
    return () => window.removeEventListener("keydown", handleKeyDown, true)
  }, [active])

  useEffect(() => {
    if (!active) {
      return
    }

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [active])

  const runInstall = useCallback(async () => {
    if (!activeAvailable) {
      return
    }

    const available = activeAvailable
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
      setState({
        kind: "error",
        message: formatError(error),
        checkedAt: Date.now(),
        available,
      })
    }
  }, [activeAvailable, setState])

  if (!active) {
    return null
  }

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="mandatory-update-title"
      className="fixed inset-0 z-[110] flex items-center justify-center bg-background/85 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[85vh] w-full max-w-xl flex-col gap-4 overflow-hidden rounded-lg border bg-card p-6 shadow-2xl">
        <header className="space-y-1">
          <h2 id="mandatory-update-title" className="text-lg font-semibold">
            必须升级到新版本
          </h2>
          <p className="text-sm text-muted-foreground">
            为了继续使用猫头鹰，请下载并安装最新版本。
          </p>
        </header>

        <DialogBody state={state} />

        <footer className="flex justify-end gap-2">
          <ActionButton state={state} onInstall={runInstall} />
        </footer>
      </div>
    </div>
  )
}

function DialogBody({ state }: { state: UpdateState }) {
  if (state.kind === "available") {
    const { update } = state.available

    return (
      <div className="flex flex-1 flex-col gap-3 overflow-hidden">
        <div className="text-sm">
          <span className="font-medium">新版本：</span>
          <span className="font-mono">{update.version}</span>
        </div>
        <ReleaseNotes body={update.body} />
      </div>
    )
  }

  if (state.kind === "downloading") {
    const progress = state.total > 0 ? Math.min(100, (state.downloaded / state.total) * 100) : 0

    return (
      <div className="space-y-3">
        <p className="text-sm">正在下载新版本，请勿关闭应用。</p>
        <Progress value={progress} />
        <p className="font-mono text-xs text-muted-foreground">
          {formatDownloadSize(state.downloaded, state.total)}
          {` · ${Math.round(progress)}%`}
        </p>
      </div>
    )
  }

  if (state.kind === "installing") {
    return (
      <div className="flex items-center gap-3 text-sm">
        <LoaderCircle className="h-4 w-4 animate-spin text-emphasis" />
        <span>正在安装，应用即将自动重启。</span>
      </div>
    )
  }

  if (state.kind === "error") {
    return (
      <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
        <div className="min-w-0">
          <p className="font-medium text-destructive">升级失败</p>
          <p className="mt-1 break-words text-muted-foreground">{state.message}</p>
          <p className="mt-2 text-xs text-muted-foreground">
            请检查网络连接后重试。如仍无法连接，请联系猫头鹰客服。
          </p>
        </div>
      </div>
    )
  }

  return null
}

function ActionButton({
  state,
  onInstall,
}: {
  state: UpdateState
  onInstall: () => void
}) {
  if (state.kind === "available" || state.kind === "error") {
    return (
      <Button type="button" onClick={onInstall}>
        {state.kind === "available" ? <Download /> : <RefreshCw />}
        {state.kind === "available" ? "下载并重启" : "重试"}
      </Button>
    )
  }

  if (state.kind === "downloading" || state.kind === "installing") {
    return (
      <Button type="button" disabled>
        <LoaderCircle className="animate-spin" />
        {state.kind === "downloading" ? "下载中" : "安装中"}
      </Button>
    )
  }

  return null
}

function ReleaseNotes({ body }: { body?: string }) {
  const content = body?.trim() || "本次更新未提供 release notes。"

  return (
    <div className="flex-1 overflow-auto rounded-md border bg-muted/20 p-3 text-sm leading-7">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkBreaks]}
        components={{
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
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}

function getMandatoryAvailable(state: UpdateState): AvailableUpdate | null {
  if (
    (state.kind === "available" ||
      state.kind === "downloading" ||
      state.kind === "installing" ||
      state.kind === "error") &&
    state.available?.meta.mandatoryActive
  ) {
    return state.available
  }

  return null
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function formatDownloadSize(downloaded: number, total: number): string {
  const downloadedMB = formatMB(downloaded)

  if (total > 0) {
    return `${downloadedMB} MB / ${formatMB(total)} MB`
  }

  return `${downloadedMB} MB / 未知大小`
}

function formatMB(bytes: number): string {
  return (bytes / 1024 / 1024).toFixed(1)
}
