import { FormEvent, useCallback, useEffect, useState } from "react"
import { Loader2, RefreshCw, Ticket } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { LoadingState } from "@/components/ui/loading-state"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsContent, TabsIndicator, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  formatCurrency,
  formatDateTime,
  formatRedeemStatus,
  formatRedeemType,
} from "@/components/account/format"
import * as redeemApi from "@/lib/api/redeem"
import { refreshMembershipEntitlement } from "@/lib/membership-entitlement"
import { useAuthStore } from "@/stores/auth-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import type { RedeemCode } from "@/lib/api/redeem"

const REDEEM_HISTORY_LIMIT = 25

export function RedeemTab() {
  const [activeSection, setActiveSection] = useState<"redeem" | "history">("redeem")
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
      showErrorToast(err)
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
        await useAuthStore.getState().refreshProfile()
      } else if (result.type === "subscription") {
        await refreshMembershipEntitlement()
        showToast(formatSubscriptionToast(result), "success")
      } else {
        showToast("兑换成功", "success")
      }

      await reloadHistory(true)
    } catch (err) {
      showErrorToast(err)
    } finally {
      setRedeeming(false)
    }
  }

  return (
    <Tabs
      value={activeSection}
      onValueChange={(value) => {
        if (value === "redeem" || value === "history") {
          setActiveSection(value)
        }
      }}
      className="mx-auto w-full max-w-5xl gap-6 px-8 pb-10 pt-3"
    >
      <div className="flex min-w-0 items-center justify-between gap-3">
        <TabsList
          className="relative h-9 rounded-full bg-[#EFEEE9] p-1"
          aria-label="兑换码内容"
        >
          <TabsIndicator className="rounded-full bg-[#FAF9F5] shadow-[0_1px_3px_rgb(31_38_33_/_10%)]" />
          <TabsTrigger
            value="redeem"
            className="z-10 h-7 flex-none rounded-full px-4 text-xs font-normal data-active:bg-transparent data-active:text-foreground data-active:shadow-none"
          >
            兑换
          </TabsTrigger>
          <TabsTrigger
            value="history"
            className="z-10 h-7 flex-none rounded-full px-4 text-xs font-normal data-active:bg-transparent data-active:text-foreground data-active:shadow-none"
          >
            兑换历史
          </TabsTrigger>
        </TabsList>

        {activeSection === "history" ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            tooltip="刷新兑换历史"
            className="shrink-0 text-[#969791] hover:bg-[#EFEEE9] hover:text-foreground"
            onClick={() => void reloadHistory(true)}
            disabled={loading || refreshing}
          >
            {refreshing ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <RefreshCw className="size-4" />
            )}
          </Button>
        ) : null}
      </div>

      <TabsContent value="redeem">
        <section className="max-w-2xl py-2">
          <div>
            <h3 className="text-sm font-medium">使用兑换码</h3>
            <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
              输入有效兑换码，为当前账户兑换余额或猫头鹰会员权益。
            </p>
          </div>

          <form className="mt-6 flex flex-col gap-3 sm:flex-row" onSubmit={handleRedeem}>
            <Label htmlFor="redeem-code" className="sr-only">
              兑换码
            </Label>
            <div className="relative min-w-0 flex-1">
              <Ticket
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                id="redeem-code"
                value={redeemCode}
                autoComplete="off"
                disabled={redeeming}
                placeholder="输入兑换码"
                className="h-10 rounded-xl border-[#E1DED7] bg-[#FAF9F5] pl-9 font-mono text-xs shadow-none"
                onChange={(event) => setRedeemCode(event.target.value)}
              />
            </div>
            <Button
              type="submit"
              disabled={redeeming}
              className="bg-[#566B5F] px-5 text-xs font-normal text-white hover:bg-[#495C52]"
            >
              {redeeming ? <Loader2 className="size-4 animate-spin" /> : null}
              {redeeming ? "兑换中..." : "兑换"}
            </Button>
          </form>
        </section>
      </TabsContent>

      <TabsContent value="history" className="min-w-0">
        {loading ? (
          <LoadingState text="加载兑换历史..." />
        ) : history.length === 0 ? (
          <div className="border-b border-[#E7E5DE] py-14 text-center text-xs text-muted-foreground">
            暂无兑换记录
          </div>
        ) : (
          <div className="min-w-0">
            <p className="mb-5 text-xs text-muted-foreground/70">
              最近 {REDEEM_HISTORY_LIMIT} 条兑换记录
            </p>
            <Table className="min-w-[680px]">
              <TableHeader className="text-xs text-muted-foreground">
                <TableRow className="border-[#E7E5DE] hover:bg-transparent">
                  <TableHead className="h-auto px-0 pb-3 text-xs font-medium text-foreground">
                    兑换码
                  </TableHead>
                  <TableHead className="h-auto px-4 pb-3 text-xs font-medium text-foreground">
                    类型
                  </TableHead>
                  <TableHead className="h-auto px-4 pb-3 text-xs font-medium text-foreground">
                    金额
                  </TableHead>
                  <TableHead className="h-auto px-4 pb-3 text-xs font-medium text-foreground">
                    状态
                  </TableHead>
                  <TableHead className="h-auto px-4 pb-3 text-xs font-medium text-foreground">
                    使用时间
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((item) => (
                  <TableRow key={item.id} className="border-[#E7E5DE] hover:bg-transparent">
                    <TableCell className="px-0 py-5 font-mono text-xs text-muted-foreground">
                      {item.code}
                    </TableCell>
                    <TableCell className="px-4 py-5 text-xs text-muted-foreground">
                      {formatRedeemType(item.type)}
                    </TableCell>
                    <TableCell className="px-4 py-5 text-xs text-muted-foreground">
                      {formatCurrency(item.value)}
                    </TableCell>
                    <TableCell className="px-4 py-5">
                      <Badge
                        variant={item.status === "used" ? undefined : "muted"}
                        size="xs"
                        className={item.status === "used"
                          ? "shrink-0 border-[#79AA88] bg-[#EEF5F0] font-normal text-[#287D46]"
                          : "shrink-0 font-normal"}
                      >
                        {formatRedeemStatus(item.status)}
                      </Badge>
                    </TableCell>
                    <TableCell className="px-4 py-5 text-xs text-muted-foreground">
                      {formatDateTime(item.used_at)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </TabsContent>
    </Tabs>
  )
}

function formatSubscriptionToast(result: RedeemCode): string {
  if (typeof result.validity_days === "number" && result.validity_days > 0) {
    return `订阅已激活(${result.validity_days} 天)`
  }
  return "订阅已激活"
}
