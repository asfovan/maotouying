import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AlertTriangle, CheckCircle2, CreditCard, Loader2, RefreshCw } from "lucide-react"
import { RechargeDialog } from "@/components/account/dialogs/recharge-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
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
import {
  formatStripeAmountLimit,
  isPaidStatus,
  validateStripePaymentAmount,
} from "@/lib/api/payment"
import { getErrorMessage } from "@/lib/api-client"
import { useAuthStore, useBalanceState, useProfile } from "@/stores/auth-store"
import { showErrorToast } from "@/stores/toast-store"
import type {
  CreateOrderResponse,
  PaymentOrder,
  StripePaymentConfiguration,
} from "@/lib/api/payment"

const ORDERS_PAGE_SIZE = 10
const QUICK_RECHARGE_AMOUNTS = [50, 100, 200, 300] as const

type RechargeAttempt = {
  id: number
  amount: number
}

export function WalletTab() {
  const profile = useProfile()
  const balanceState = useBalanceState()
  const [orders, setOrders] = useState<PaymentOrder[]>([])
  const [ordersTotal, setOrdersTotal] = useState(0)
  const [ordersPage, setOrdersPage] = useState(1)
  const [ordersPageLoading, setOrdersPageLoading] = useState(false)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [activeSection, setActiveSection] = useState<"balance" | "orders">("balance")
  const [rechargeAttempt, setRechargeAttempt] = useState<RechargeAttempt | null>(null)
  const rechargeAttemptIdRef = useRef(0)
  const [customAmountDraft, setCustomAmountDraft] = useState("")
  const [paymentConfig, setPaymentConfig] = useState<StripePaymentConfiguration | null>(null)
  const [paymentConfigLoading, setPaymentConfigLoading] = useState(true)
  const [paymentConfigError, setPaymentConfigError] = useState<string | null>(null)
  const [rechargeSuccessMessage, setRechargeSuccessMessage] = useState<string | null>(null)

  const pageCount = useMemo(
    () => Math.max(1, Math.ceil(ordersTotal / ORDERS_PAGE_SIZE)),
    [ordersTotal],
  )
  const paginationItems = useMemo(
    () => buildPaginationItems(ordersPage, pageCount),
    [ordersPage, pageCount],
  )
  const customAmount = useMemo(() => {
    const value = customAmountDraft.trim()
    if (!value) return null
    const amount = Number(value)
    return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : Number.NaN
  }, [customAmountDraft])
  const customAmountError = customAmount === null
    ? null
    : validateStripePaymentAmount(customAmount, paymentConfig)

  const reloadPaymentConfig = useCallback(async () => {
    setPaymentConfigLoading(true)
    setPaymentConfigError(null)
    try {
      const next = await paymentApi.getStripePaymentConfiguration({ force: true })
      setPaymentConfig(next)
      if (!next.available) {
        setPaymentConfigError(next.unavailableReason ?? "Stripe 支付暂不可用")
      }
    } catch (err) {
      setPaymentConfig(null)
      setPaymentConfigError(getErrorMessage(err))
    } finally {
      setPaymentConfigLoading(false)
    }
  }, [])

  const reloadOrders = useCallback(async (page: number) => {
    setOrdersPageLoading(true)
    try {
      const result = await paymentApi.listOrders({
        page: Math.max(1, page),
        page_size: ORDERS_PAGE_SIZE,
      })
      setOrders(result.items)
      setOrdersTotal(result.total)
      setOrdersPage(result.page)
    } catch (err) {
      showErrorToast(err)
    } finally {
      setOrdersPageLoading(false)
    }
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
    void reloadPaymentConfig()
    // Only run once on mount; subsequent reloads go through the explicit
    // refresh / pagination handlers below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadPaymentConfig])

  const beginRecharge = useCallback((amount: number) => {
    rechargeAttemptIdRef.current += 1
    setRechargeAttempt({
      id: rechargeAttemptIdRef.current,
      amount,
    })
  }, [])

  const handleRechargeOpenChange = useCallback((nextOpen: boolean) => {
    if (!nextOpen) {
      setRechargeAttempt(null)
    }
  }, [])

  const handleRechargeSuccess = useCallback(async (order: CreateOrderResponse) => {
    setActiveSection("balance")
    setRechargeSuccessMessage(`充值成功，已到账 ${formatCurrency(order.amount)}。`)
    await reloadAll({ silent: true, page: 1 })
  }, [reloadAll])

  function handleQuickRechargeAmount(amount: number) {
    if (validateStripePaymentAmount(amount, paymentConfig)) {
      return
    }
    setRechargeSuccessMessage(null)
    setCustomAmountDraft("")
    beginRecharge(amount)
  }

  function handleCustomRecharge() {
    if (
      customAmount === null
      || !Number.isFinite(customAmount)
      || validateStripePaymentAmount(customAmount, paymentConfig)
    ) {
      return
    }
    setRechargeSuccessMessage(null)
    beginRecharge(customAmount)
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
            {rechargeSuccessMessage ? (
              <div
                role="status"
                aria-live="polite"
                className="flex items-start gap-3 rounded-xl border border-[#DDE5DE] bg-[#F0F5F1] px-4 py-3 text-[#41604C]"
              >
                <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <p className="text-xs leading-5">{rechargeSuccessMessage}</p>
              </div>
            ) : null}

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
                        disabled={paymentConfigLoading
                          || rechargeAttempt !== null
                          || paymentConfig?.balanceDisabled
                          || validateStripePaymentAmount(amount, paymentConfig) !== null}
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
                        onChange={(event) => setCustomAmountDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault()
                            handleCustomRecharge()
                          }
                        }}
                      />
                    </div>

                    <Button
                      type="button"
                      className="h-10 shrink-0 bg-[#566B5F] px-5 text-xs font-normal text-white hover:bg-[#495C52]"
                      onClick={handleCustomRecharge}
                      disabled={customAmount === null
                        || rechargeAttempt !== null
                        || customAmountError !== null
                        || paymentConfig?.balanceDisabled}
                    >
                      <CreditCard className="h-4 w-4" />
                      充值
                    </Button>
                  </div>
                  <div className="space-y-1 text-[10px] text-muted-foreground">
                    <p>{paymentConfigLoading ? "正在读取实时支付范围..." : formatStripeAmountLimit(paymentConfig)}</p>
                    {customAmountError ? <p className="text-destructive">{customAmountError}</p> : null}
                    {paymentConfigError ? (
                      <p className="text-amber-700 dark:text-amber-300">
                        {paymentConfigError}
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          className="ml-1 h-auto px-0 py-0 text-[10px]"
                          onClick={() => void reloadPaymentConfig()}
                        >
                          重新加载
                        </Button>
                      </p>
                    ) : null}
                  </div>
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

              {ordersTotal > 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E7E5DE] py-4 text-xs">
                  <span className="text-muted-foreground">
                    {(ordersPage - 1) * ORDERS_PAGE_SIZE + 1}–{Math.min(ordersPage * ORDERS_PAGE_SIZE, ordersTotal)} / 共 {ordersTotal} 条
                  </span>
                  <nav className="flex items-center gap-1.5" aria-label="订单分页">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="text-xs font-normal"
                      disabled={ordersPage <= 1 || refreshing || ordersPageLoading}
                      onClick={() => void reloadOrders(ordersPage - 1)}
                    >
                      上一页
                    </Button>
                    {paginationItems.map((item, index) => item === "ellipsis" ? (
                      <span key={`ellipsis-${index}`} className="flex size-8 items-center justify-center text-muted-foreground" aria-hidden="true">
                        …
                      </span>
                    ) : (
                      <Button
                        key={item}
                        type="button"
                        variant={item === ordersPage ? "default" : "outline"}
                        size="icon-sm"
                        className="text-xs font-normal"
                        aria-label={`第 ${item} 页`}
                        aria-current={item === ordersPage ? "page" : undefined}
                        disabled={refreshing || ordersPageLoading}
                        onClick={() => void reloadOrders(item)}
                      >
                        {item}
                      </Button>
                    ))}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="text-xs font-normal"
                      disabled={ordersPage >= pageCount || refreshing || ordersPageLoading}
                      onClick={() => void reloadOrders(ordersPage + 1)}
                    >
                      下一页
                    </Button>
                    {ordersPageLoading ? <Loader2 className="ml-1 size-4 animate-spin text-muted-foreground" aria-label="正在加载订单" /> : null}
                  </nav>
                </div>
              ) : null}
            </section>
          </TabsContent>
        </>
      ) : null}

      {rechargeAttempt ? (
        <RechargeDialog
          key={rechargeAttempt.id}
          open
          onOpenChange={handleRechargeOpenChange}
          amount={rechargeAttempt.amount}
          paymentConfig={paymentConfig}
          onSuccess={handleRechargeSuccess}
        />
      ) : null}
    </Tabs>
  )
}

function formatCnyAmount(value: number): string {
  const amount = Number.isFinite(value) ? value : 0
  return `￥${amount.toFixed(2)}`
}

function buildPaginationItems(currentPage: number, pageCount: number): Array<number | "ellipsis"> {
  const activePage = Math.min(Math.max(1, currentPage), pageCount)
  if (pageCount <= 7) {
    return Array.from({ length: pageCount }, (_, index) => index + 1)
  }

  if (activePage <= 4) {
    return [1, 2, 3, 4, 5, "ellipsis", pageCount]
  }
  if (activePage >= pageCount - 3) {
    return [1, "ellipsis", pageCount - 4, pageCount - 3, pageCount - 2, pageCount - 1, pageCount]
  }
  return [1, "ellipsis", activePage - 1, activePage, activePage + 1, "ellipsis", pageCount]
}
