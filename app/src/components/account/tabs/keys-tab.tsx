import { useCallback, useEffect, useState } from "react"
import { AlertTriangle, KeyRound, Loader2, RefreshCw, RotateCcw } from "lucide-react"
import { RegenerateKeyDialog } from "@/components/account/dialogs/regenerate-key-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import * as keysApi from "@/lib/api/keys"
import { getErrorMessage } from "@/lib/api-client"
import type { ApiKey } from "@/lib/api/keys"

type KeyListItem = Omit<ApiKey, "key"> & {
  keyMasked: string
}

export function KeysTab() {
  const [keys, setKeys] = useState<KeyListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)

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

  return (
    <div className="mx-auto max-w-5xl px-8 py-8">
      <section className="rounded-lg border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b p-5">
          <div>
            <h3 className="text-base font-semibold">API Key</h3>
            <p className="mt-1 text-xs text-muted-foreground">榛果网关 Key 由账户自动管理</p>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={reload} disabled={loading}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              刷新
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => setDialogOpen(true)}
            >
              <RotateCcw className="h-4 w-4" />
              重新生成
            </Button>
          </div>
        </div>

        {error ? (
          <div className="p-5">
            <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-4">
              <div className="flex items-start gap-2 text-sm text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
              <Button type="button" variant="outline" size="sm" className="mt-4" onClick={reload}>
                <RefreshCw className="h-4 w-4" />
                重试
              </Button>
            </div>
          </div>
        ) : loading ? (
          <div className="flex min-h-48 items-center justify-center text-sm text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            加载中...
          </div>
        ) : keys.length === 0 ? (
          <div className="p-5">
            <div className="rounded-lg border bg-muted/20 p-6 text-center">
              <KeyRound className="mx-auto h-8 w-8 text-muted-foreground" />
              <p className="mt-3 text-sm font-medium">当前账户无 API Key,请联系管理员</p>
              <Button type="button" variant="outline" size="sm" className="mt-4" onClick={reload}>
                <RefreshCw className="h-4 w-4" />
                刷新
              </Button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b bg-muted/30 text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">名称</th>
                  <th className="px-4 py-3 font-medium">API Key</th>
                  <th className="px-4 py-3 font-medium">状态</th>
                  <th className="px-4 py-3 font-medium">用量</th>
                  <th className="px-4 py-3 font-medium">上次使用</th>
                  <th className="px-4 py-3 font-medium">创建时间</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {keys.map((item) => (
                  <tr key={item.id} className="hover:bg-muted/20">
                    <td className="px-4 py-3 font-medium">{item.name || "default"}</td>
                    <td className="px-4 py-3 font-mono text-xs">{item.keyMasked}</td>
                    <td className="px-4 py-3">
                      <Badge variant={item.status === "active" ? "success" : "muted"}>
                        {item.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">{formatQuota(item)}</td>
                    <td className="px-4 py-3 text-muted-foreground">{formatRelativeTime(item.last_used_at)}</td>
                    <td className="px-4 py-3 text-muted-foreground">{formatDateTime(item.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <RegenerateKeyDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSuccess={reload}
      />
    </div>
  )
}

function toKeyListItem(apiKey: ApiKey): KeyListItem {
  const { key, ...rest } = apiKey
  return {
    ...rest,
    keyMasked: maskKey(key),
  }
}

function maskKey(plain: string): string {
  if (!plain || plain.length <= 8) {
    return "***"
  }
  return `${plain.slice(0, 3)}***${plain.slice(-4)}`
}

function formatQuota(item: KeyListItem): string {
  if (!item.quota) {
    return `${formatCurrency(item.quota_used)} / 不限`
  }
  return `${formatCurrency(item.quota_used)} / ${formatCurrency(item.quota)}`
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(value) ? value : 0)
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
