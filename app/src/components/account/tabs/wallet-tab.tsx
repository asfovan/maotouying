import { useCallback, useEffect, useMemo, useState } from "react"
import { AlertTriangle, CreditCard, Loader2, QrCode, RefreshCw } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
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
  formatOrderType,
  formatOrderStatus,
  formatPaymentType,
  getOrderBadgeVariant,
} from "@/components/account/format"
import * as paymentApi from "@/lib/api/payment"
import { isPaidStatus } from "@/lib/api/payment"
import { getErrorMessage } from "@/lib/api-client"
import { useAuthStore, useBalanceState, useProfile } from "@/stores/auth-store"
import { showErrorToast } from "@/stores/toast-store"
import type { PaymentOrder } from "@/lib/api/payment"

const ORDERS_PAGE_SIZE = 20
const QUICK_RECHARGE_AMOUNTS = [50, 100, 200, 300] as const

export function WalletTab() {
  const profile = useProfile()
  const balanceState = useBalanceState()
  const [orders, setOrders] = useState<PaymentOrder[]>([])
  const [ordersTotal, setOrdersTotal] = useState(0)
  const [ordersPage, setOrdersPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [activeSection, setActiveSection] = useState<"balance" | "orders">("balance")
  const [rechargeOpen, setRechargeOpen] = useState(false)
  const [customAmountDraft, setCustomAmountDraft] = useState("")
  const [selectedRechargeAmount, setSelectedRechargeAmount] = useState<number | null>(null)

  const pageCount = useMemo(
    () => Math.max(1, Math.ceil(ordersTotal / ORDERS_PAGE_SIZE)),
    [ordersTotal],
  )

  const reloadOrders = useCallback(async (page: number) => {
    const result = await paymentApi.listOrders({
      page,
      page_size: ORDERS_PAGE_SIZE,
    })
    setOrders(result.items)
    setOrdersTotal(result.total)
    setOrdersPage(result.page)
  }, [])

  const reloadAll = useCallback(
    async ({ silent = false, page }: { silent?: boolean; page?: number } = {}) => {
      const targetPage = page ?? ordersPage
      if (silent) {
        setRefreshing(true)
      } else {
        setLoading(true)
        setError(null)
      }
      try {
        const [, ordersPageData] = await Promise.all([
          useAuthStore.getState().refreshProfile(),
          paymentApi.listOrders({
            page: targetPage,
            page_size: ORDERS_PAGE_SIZE,
          }),
        ])
        setOrders(ordersPageData.items)
        setOrdersTotal(ordersPageData.total)
        setOrdersPage(ordersPageData.page)
      } catch (err) {
        if (silent) {
          showErrorToast(err)
        } else {
          setError(getErrorMessage(err))
        }
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [ordersPage],
  )

  useEffect(() => {
    void reloadAll({ page: 1 })
    // Only run once on mount; subsequent reloads go through the explicit
    // refresh / pagination handlers below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function handleQuickRechargeAmount(amount: number) {
    setCustomAmountDraft("")
    setSelectedRechargeAmount(amount)
    setRechargeOpen(true)
  }

  function commitCustomRechargeAmount() {
    const normalized = customAmountDraft.trim()
    if (!normalized) {
      setSelectedRechargeAmount(null)
      return
    }

    const amount = Number(normalized)
    if (!Number.isFinite(amount) || amount <= 0) {
      setSelectedRechargeAmount(null)
      return
    }

    setSelectedRechargeAmount(Math.round(amount * 100) / 100)
  }

  return (
    <Tabs
      value={activeSection}
      onValueChange={(value) => {
        if (value === "balance" || value === "orders") {
          setActiveSection(value)
        }
      }}
      className="mx-auto w-full max-w-5xl gap-6 px-8 pb-10 pt-3"
    >
      <div className="flex min-w-0 items-center justify-between gap-3">
        <TabsList
          className="relative h-9 rounded-full bg-[#EFEEE9] p-1"
          aria-label="钱包内容"
        >
          <TabsIndicator className="rounded-full bg-[#FAF9F5] shadow-[0_1px_3px_rgb(31_38_33_/_10%)]" />
          <TabsTrigger
            value="balance"
            className="z-10 h-7 flex-none rounded-full px-4 text-xs font-normal data-active:bg-transparent data-active:text-foreground data-active:shadow-none"
          >
            账户余额
          </TabsTrigger>
          <TabsTrigger
            value="orders"
            className="z-10 h-7 flex-none rounded-full px-4 text-xs font-normal data-active:bg-transparent data-active:text-foreground data-active:shadow-none"
          >
            我的订单
          </TabsTrigger>
        </TabsList>

        {activeSection === "orders" ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            tooltip="刷新订单"
            className="shrink-0 text-[#969791] hover:bg-[#EFEEE9] hover:text-foreground"
            onClick={() => void reloadAll({ silent: true })}
            disabled={refreshing}
          >
            {refreshing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
          </Button>
        ) : null}
      </div>

      {loading ? <LoadingState text="加载钱包..." /> : null}

      {!loading && error ? (
        <div className="rounded-xl border border-destructive/20 bg-destructive/5 p-4">
          <div className="flex items-start gap-2 text-xs text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-4 text-xs"
            onClick={() => void reloadAll({ page: 1 })}
          >
            <RefreshCw className="h-4 w-4" />
            重试
          </Button>
        </div>
      ) : null}

      {!loading && !error ? (
        <>
          <TabsContent value="balance" className="flex max-w-4xl flex-col gap-10 pt-2">
            <section className="space-y-4">
              <div className="flex min-w-0 items-start justify-between gap-4">
                <div>
                  <h3 className="text-sm font-medium">可用余额</h3>
                  <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                    用于榛果API 模型调用及相关服务消费。
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  tooltip="刷新余额"
                  className="text-[#969791] hover:bg-[#EFEEE9] hover:text-foreground"
                  onClick={() => void reloadAll({ silent: true })}
                  disabled={refreshing}
                >
                  {refreshing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <RefreshCw className="h-4 w-4" />
                  )}
                </Button>
              </div>

              <div className="rounded-[20px] bg-[#EEEEEA] px-5 py-5">
                <div className="text-[34px] font-medium tracking-tight tabular-nums">
                  {balanceState.balance === null ? "待确认" : formatCurrency(balanceState.balance)}
                </div>
                {balanceState.freshness !== "fresh" ? (
                  <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-300">
                    {balanceState.balance === null
                      ? "余额待确认，当前尚无可用的本地缓存。"
                      : "余额待确认，当前保留最近一次有效结果。"}
                  </p>
                ) : null}
                <p className="mt-3 text-xs text-muted-foreground">
                  累计充值：{formatCnyAmount(profile?.total_recharged ?? 0)}
                </p>
              </div>
            </section>

            <section className="space-y-5 pb-2">
              <div>
                <h3 className="text-sm font-medium">充值</h3>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  ￥1 = $1 可用余额，到帐后不可提现、不可转让
                </p>
              </div>

              <div className="space-y-6">
                <div className="space-y-3">
                  <p className="text-[11px] text-muted-foreground">快捷金额</p>
                  <div className="grid max-w-2xl grid-cols-2 gap-3 sm:grid-cols-4">
                    {QUICK_RECHARGE_AMOUNTS.map((amount) => (
                      <Button
                        key={amount}
                        type="button"
                        variant="ghost"
                        className="h-10 w-full rounded-[14px] bg-[#EEEEEA] px-4 text-xs font-normal text-[#566B5F] hover:bg-[#E5E3DD] hover:text-[#566B5F]"
                        onClick={() => handleQuickRechargeAmount(amount)}
                      >
                        ￥{amount}
                      </Button>
                    ))}
                  </div>
                </div>

                <div className="space-y-3">
                  <p className="text-[11px] text-muted-foreground">自定义金额</p>
                  <div className="flex max-w-xl flex-col gap-3 sm:flex-row sm:items-center">
                    <div className="relative w-full sm:max-w-[260px]">
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-xs text-muted-foreground"
                      >
                        ￥
                      </span>
                      <Input
                        type="text"
                        inputMode="decimal"
                        value={customAmountDraft}
                        placeholder="输入充值金额"
                        aria-label="自定义充值金额"
                        className="h-10 rounded-xl border-[#E1DED7] bg-[#FAF9F5] pl-8 text-xs shadow-none"
                        onChange={(event) => {
                          setCustomAmountDraft(event.target.value)
                          setSelectedRechargeAmount(null)
                        }}
                        onBlur={commitCustomRechargeAmount}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault()
                            event.currentTarget.blur()
                          }
                        }}
                      />
                    </div>

                    {selectedRechargeAmount !== null && customAmountDraft.trim() !== "" ? (
                      <Button
                        type="button"
                        className="h-10 shrink-0 bg-[#566B5F] px-5 text-xs font-normal text-white hover:bg-[#495C52]"
                        onClick={() => setRechargeOpen(true)}
                      >
                        <CreditCard className="h-4 w-4" />
                        充值
                      </Button>
                    ) : null}
                  </div>
                  <p className="text-[10px] text-muted-foreground">单笔最低 xx 元</p>
                </div>
              </div>
            </section>
          </TabsContent>

          <TabsContent value="orders" className="min-w-0">
            <section className="min-w-0">
              {orders.length === 0 ? (
                <div className="border-b border-[#E7E5DE] py-14 text-center text-xs text-muted-foreground">
                  暂无订单
                </div>
              ) : (
                <Table className="min-w-[700px]">
                  <TableHeader className="text-xs text-muted-foreground">
                    <TableRow className="border-[#E7E5DE] hover:bg-transparent">
                      <TableHead className="h-auto px-0 pb-3 text-xs font-medium text-foreground">创建时间</TableHead>
                      <TableHead className="h-auto px-4 pb-3 text-xs font-medium text-foreground">金额</TableHead>
                      <TableHead className="h-auto px-4 pb-3 text-xs font-medium text-foreground">类型</TableHead>
                      <TableHead className="h-auto px-4 pb-3 text-xs font-medium text-foreground">支付方式</TableHead>
                      <TableHead className="h-auto px-4 pb-3 text-xs font-medium text-foreground">订单号</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {orders.map((order) => (
                      <TableRow
                        key={order.id}
                        className="border-[#E7E5DE] hover:bg-transparent"
                      >
                        <TableCell className="px-0 py-5 text-xs text-muted-foreground">
                          <div className="flex items-center gap-2">
                            <span>{formatDateTime(order.created_at)}</span>
                            <Badge
                              variant={getOrderBadgeVariant(order.status)}
                              size="xs"
                              className={isPaidStatus(order.status)
                                ? "shrink-0 border-[#79AA88] bg-[#EEF5F0] font-normal text-[#287D46]"
                                : "shrink-0 font-normal"}
                            >
                              {formatOrderStatus(order.status)}
                            </Badge>
                          </div>
                        </TableCell>
                        <TableCell className="px-4 py-5 text-xs font-normal text-muted-foreground">
                          {formatCurrency(order.amount)}
                        </TableCell>
                        <TableCell className="px-4 py-5 text-xs text-muted-foreground">
                          {formatOrderType(order.order_type)}
                        </TableCell>
                        <TableCell className="px-4 py-5 text-xs text-muted-foreground">
                          {formatPaymentType(order.payment_type)}
                        </TableCell>
                        <TableCell className="px-4 py-5 font-mono text-xs text-muted-foreground">
                          {order.out_trade_no}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}

              {ordersTotal > ORDERS_PAGE_SIZE ? (
                <div className="flex flex-wrap items-center justify-between gap-3 py-4 text-xs">
                  <span className="text-muted-foreground">共 {ordersTotal} 条</span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="text-xs"
                      disabled={ordersPage <= 1 || refreshing}
                      onClick={() => void reloadOrders(ordersPage - 1)}
                    >
                      上一页
                    </Button>
                    <span className="min-w-16 text-center text-xs text-muted-foreground">
                      {ordersPage} / {pageCount}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="text-xs"
                      disabled={ordersPage >= pageCount || refreshing}
                      onClick={() => void reloadOrders(ordersPage + 1)}
                    >
                      下一页
                    </Button>
                  </div>
                </div>
              ) : null}
            </section>
          </TabsContent>
        </>
      ) : null}

      <Dialog open={rechargeOpen} onOpenChange={setRechargeOpen}>
        <DialogContent
          size="sm"
          className="z-[90] bg-[#FAF9F5]"
          overlayClassName="z-[90]"
        >
          <DialogHeader>
            <DialogTitle className="text-sm">充值二维码</DialogTitle>
            <DialogDescription className="text-xs">
              {selectedRechargeAmount === null
                ? "支付二维码将在后续版本接入"
                : `充值金额：${formatCnyAmount(selectedRechargeAmount)}`}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col items-center py-4">
            <div className="flex size-40 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#D8D5CC] bg-white text-muted-foreground">
              <QrCode className="size-14 stroke-[1.25]" />
              <span className="text-xs">二维码占位</span>
            </div>
            <p className="mt-3 text-center text-xs text-muted-foreground">
              二维码支付功能将在后续版本开放
            </p>
          </DialogBody>
          <DialogFooter className="border-t-0 bg-transparent">
            <Button
              type="button"
              className="bg-[#566B5F] text-xs font-normal text-white hover:bg-[#495C52]"
              onClick={() => setRechargeOpen(false)}
            >
              知道了
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Tabs>
  )
}

function formatCnyAmount(value: number): string {
  const amount = Number.isFinite(value) ? value : 0
  return `￥${amount.toFixed(2)}`
}
