import { useCallback, useEffect, useState, type ReactNode } from "react"
import { AlertTriangle, Check, Copy, KeyRound, Loader2, RefreshCw } from "lucide-react"
import { RegenerateKeyDialog } from "@/components/account/dialogs/regenerate-key-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { LoadingState } from "@/components/ui/loading-state"
import * as keysApi from "@/lib/api/keys"
import { getErrorMessage } from "@/lib/api-client"
import { showErrorToast, showToast } from "@/stores/toast-store"
import type { ApiKey } from "@/lib/api/keys"

type KeyListItem = Omit<ApiKey, "key"> & {
  keyMasked: string
  keyValue: string
}

export function KeysTab() {
  const [keys, setKeys] = useState<KeyListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [copiedKeyId, setCopiedKeyId] = useState<number | null>(null)

  const reload = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      const page = await keysApi.list({
        page: 1,
        page_size: 50,
        sort_by: "created_at",
        sort_order: "desc",
      })
      setKeys(page.items.map(toKeyListItem))
    } catch (err) {
      setError(getErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  const copyApiKey = useCallback(async (item: KeyListItem) => {
    try {
      await navigator.clipboard.writeText(item.keyValue)
      setCopiedKeyId(item.id)
      showToast("API Key 已复制", "success")
      window.setTimeout(() => {
        setCopiedKeyId((current) => current === item.id ? null : current)
      }, 1500)
    } catch (err) {
      showErrorToast(err, { operation: "复制 API Key" })
    }
  }, [])

  return (
    <div className="px-8 pb-10">
      {error ? (
        <section className="border-b border-[#E7E5DE] pb-[14px] pt-6">
          <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-4">
            <div className="flex items-start gap-2 text-xs text-destructive">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
            <Button type="button" variant="outline" size="sm" className="mt-4 text-xs" onClick={reload}>
              <RefreshCw className="h-4 w-4" />
              重试
            </Button>
          </div>
        </section>
      ) : loading ? (
        <LoadingState text="加载 API Key..." />
      ) : keys.length === 0 ? (
        <section className="border-b border-[#E7E5DE] pb-[30px] pt-10 text-center">
          <KeyRound className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-3 text-xs text-muted-foreground">当前账户无 API Key，请联系管理员</p>
        </section>
      ) : (
        <div>
          {keys.map((item, index) => (
            <div key={item.id}>
              <div className="border-b border-[#E7E5DE] pb-[14px] pt-6">
                <KeyField
                  label="API KEY"
                  action={index === 0 ? (
                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        tooltip="刷新 API Key"
                        className="text-muted-foreground hover:bg-surface-hover hover:text-muted-foreground"
                        onClick={reload}
                        disabled={loading}
                      >
                        {loading ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <RefreshCw className="h-4 w-4" />
                        )}
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        className="bg-[#FBF4F3] text-xs font-normal hover:bg-[#F6E8E6]"
                        onClick={() => setDialogOpen(true)}
                      >
                        <KeyRound className="h-4 w-4" />
                        重新生成
                      </Button>
                    </div>
                  ) : undefined}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="block truncate font-mono text-xs text-muted-foreground">
                      {item.keyMasked}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      tooltip={copiedKeyId === item.id ? "已复制" : "复制 API Key"}
                      className="shrink-0 text-[#969791] hover:bg-[#EFEEE9] hover:text-foreground"
                      onClick={() => void copyApiKey(item)}
                    >
                      {copiedKeyId === item.id ? (
                        <Check className="size-3.5 text-[#287D46]" aria-hidden="true" />
                      ) : (
                        <Copy className="size-3.5" aria-hidden="true" />
                      )}
                    </Button>
                    <Badge
                      variant={item.status === "active" ? undefined : "muted"}
                      size="xs"
                      className={item.status === "active"
                        ? "shrink-0 border-[#79AA88] bg-[#EEF5F0] font-normal text-[#287D46]"
                        : "shrink-0 font-normal"}
                    >
                      {formatStatus(item.status)}
                    </Badge>
                  </div>
                </KeyField>
              </div>
              <div className="border-b border-[#E7E5DE] pb-[14px] pt-6">
                <KeyField label="创建时间">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="text-sm text-muted-foreground">
                      {formatDateTime(item.created_at)}
                    </span>
                    <span className="text-xs text-muted-foreground/60">
                      上次使用：{formatRelativeTime(item.last_used_at)}
                    </span>
                  </div>
                </KeyField>
              </div>
            </div>
          ))}
        </div>
      )}

      <RegenerateKeyDialog open={dialogOpen} onOpenChange={setDialogOpen} onSuccess={reload} />
    </div>
  )
}

function KeyField({
  label,
  action,
  children,
}: {
  label: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="min-w-0">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="text-sm font-medium">{label}</div>
        {action}
      </div>
      {children}
    </div>
  )
}

function toKeyListItem(apiKey: ApiKey): KeyListItem {
  const { key, ...rest } = apiKey
  return {
    ...rest,
    keyMasked: maskKey(key),
    keyValue: key,
  }
}

function maskKey(plain: string): string {
  if (!plain || plain.length <= 8) {
    return "***"
  }
  return `${plain.slice(0, 3)}***${plain.slice(-4)}`
}

function formatStatus(status: string): string {
  if (status === "active") {
    return "正常"
  }
  if (status === "disabled") {
    return "已停用"
  }
  return status
}

function formatDateTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return "-"
  }
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date)
}

function formatRelativeTime(value?: string | null): string {
  if (!value) {
    return "从未使用"
  }

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return "从未使用"
  }

  const diffMs = Date.now() - date.getTime()
  const diffMinutes = Math.floor(diffMs / 60000)

  if (diffMinutes < 1) {
    return "刚刚"
  }
  if (diffMinutes < 60) {
    return `${diffMinutes} 分钟前`
  }

  const diffHours = Math.floor(diffMinutes / 60)
  if (diffHours < 24) {
    return `${diffHours} 小时前`
  }

  const diffDays = Math.floor(diffHours / 24)
  if (diffDays < 30) {
    return `${diffDays} 天前`
  }

  return formatDateTime(value)
}
