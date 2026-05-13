import { FormEvent, useCallback, useEffect, useState } from "react"
import { Loader2, RefreshCw, Ticket } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { LoadingState } from "@/components/ui/loading-state"
import {
  formatCurrency,
  formatDateTime,
  formatRedeemStatus,
  formatRedeemType,
} from "@/components/account/format"
import * as redeemApi from "@/lib/api/redeem"
import * as userApi from "@/lib/api/user"
import { getErrorMessage } from "@/lib/api-client"
import { showToast } from "@/stores/toast-store"
import type { RedeemCode } from "@/lib/api/redeem"

const REDEEM_HISTORY_LIMIT = 25

export function RedeemTab() {
  const [history, setHistory] = useState<RedeemCode[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [redeemCode, setRedeemCode] = useState("")
  const [redeeming, setRedeeming] = useState(false)

  const reloadHistory = useCallback(async (silent = false) => {
    if (silent) {
      setRefreshing(true)
    } else {
      setLoading(true)
    }
    try {
      const list = await redeemApi.getHistory({ limit: REDEEM_HISTORY_LIMIT })
      setHistory(list)
    } catch (err) {
      showToast(getErrorMessage(err), "error")
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void reloadHistory()
  }, [reloadHistory])

  async function handleRedeem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const code = redeemCode.trim()
    if (!code) {
      showToast("请输入兑换码", "error")
      return
    }

    setRedeeming(true)
    try {
      const result = await redeemApi.redeem(code)
      setRedeemCode("")

      if (result.type === "balance" || result.type === "admin_balance") {
        showToast(`已到账 ${formatCurrency(result.value)}`, "success")
        // Refresh profile so balance on the wallet tab is fresh next time.
        await userApi.getProfile().catch(() => undefined)
      } else if (result.type === "subscription") {
        showToast(formatSubscriptionToast(result), "success")
      } else {
        showToast("兑换成功", "success")
      }

      await reloadHistory(true)
    } catch (err) {
      showToast(getErrorMessage(err), "error")
    } finally {
      setRedeeming(false)
    }
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5 px-8 py-8">
      <section className="rounded-lg border bg-card p-5">
        <div className="flex items-center gap-2">
          <Ticket className="h-4 w-4 text-muted-foreground" />
          <h3 className="text-base font-semibold">使用兑换码</h3>
        </div>
        <form className="mt-4 flex flex-col gap-2 sm:flex-row" onSubmit={handleRedeem}>
          <Label htmlFor="redeem-code" className="sr-only">
            兑换码
          </Label>
          <Input
            id="redeem-code"
            value={redeemCode}
            autoComplete="off"
            disabled={redeeming}
            placeholder="输入兑换码"
            onChange={(event) => setRedeemCode(event.target.value)}
          />
          <Button type="submit" disabled={redeeming}>
            {redeeming ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ticket className="h-4 w-4" />}
            兑换
          </Button>
        </form>
      </section>

      <section className="rounded-lg border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b p-5">
          <div>
            <h3 className="text-base font-semibold">兑换历史</h3>
            <p className="mt-1 text-xs text-muted-foreground">最近 {REDEEM_HISTORY_LIMIT} 条记录</p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void reloadHistory(true)}
            disabled={loading || refreshing}
          >
            {refreshing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            刷新
          </Button>
        </div>

        {loading ? (
          <LoadingState text="加载兑换历史..." />
        ) : history.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">暂无兑换记录</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead className="border-b bg-muted/30 text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">兑换码</th>
                  <th className="px-4 py-3 font-medium">类型</th>
                  <th className="px-4 py-3 font-medium">金额</th>
                  <th className="px-4 py-3 font-medium">状态</th>
                  <th className="px-4 py-3 font-medium">使用时间</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {history.map((item) => (
                  <tr key={item.id} className="hover:bg-muted/20">
                    <td className="px-4 py-3 font-mono text-xs">{item.code}</td>
                    <td className="px-4 py-3">{formatRedeemType(item.type)}</td>
                    <td className="px-4 py-3">{formatCurrency(item.value)}</td>
                    <td className="px-4 py-3">
                      <Badge variant={item.status === "used" ? "success" : "muted"}>
                        {formatRedeemStatus(item.status)}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{formatDateTime(item.used_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}

function formatSubscriptionToast(result: RedeemCode): string {
  if (typeof result.validity_days === "number" && result.validity_days > 0) {
    return `订阅已激活(${result.validity_days} 天)`
  }
  return "订阅已激活"
}
