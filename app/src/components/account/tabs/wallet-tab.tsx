import { useCallback, useEffect, useMemo, useState } from "react"
import { AlertTriangle, CreditCard, Loader2, RefreshCw, Wallet } from "lucide-react"
import { RechargeDialog } from "@/components/account/dialogs/recharge-dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { LoadingState } from "@/components/ui/loading-state"
import {
  formatCurrency,
  formatDateTime,
  formatOrderType,
  formatOrderStatus,
  formatPaymentType,
  formatPercent,
  getOrderBadgeVariant,
} from "@/components/account/format"
import * as paymentApi from "@/lib/api/payment"
import { isPaidStatus, isPendingStatus } from "@/lib/api/payment"
import * as userApi from "@/lib/api/user"
import { getErrorMessage } from "@/lib/api-client"
import { showToast } from "@/stores/toast-store"
import type { CheckoutInfo, PaymentOrder } from "@/lib/api/payment"
import type { UserProfile } from "@/lib/api/user"

const ORDERS_PAGE_SIZE = 20

export function WalletTab() {
  const [profile, setProfile] = useState<UserProfile | null>(null)
  const [checkoutInfo, setCheckoutInfo] = useState<CheckoutInfo | null>(null)
  const [orders, setOrders] = useState<PaymentOrder[]>([])
  const [ordersTotal, setOrdersTotal] = useState(0)
  const [ordersPage, setOrdersPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [rechargeOpen, setRechargeOpen] = useState(false)
  const [verifyingOrderId, setVerifyingOrderId] = useState<number | null>(null)
  const [cancelTarget, setCancelTarget] = useState<PaymentOrder | null>(null)
  const [cancelingOrderId, setCancelingOrderId] = useState<number | null>(null)

  const pageCount = useMemo(
    () => Math.max(1, Math.ceil(ordersTotal / ORDERS_PAGE_SIZE)),
    [ordersTotal],
  )

  const alipayInfo = checkoutInfo?.methods?.alipay
  const rechargeDisabled = checkoutInfo?.balance_disabled === true || !alipayInfo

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
        const [profileData, ordersPageData, checkoutData] = await Promise.all([
          userApi.getProfile(),
          paymentApi.listOrders({
            page: targetPage,
            page_size: ORDERS_PAGE_SIZE,
          }),
          paymentApi.getCheckoutInfo(),
        ])
        setProfile(profileData)
        setOrders(ordersPageData.items)
        setOrdersTotal(ordersPageData.total)
        setOrdersPage(ordersPageData.page)
        setCheckoutInfo(checkoutData)
      } catch (err) {
        if (silent) {
          showToast(getErrorMessage(err), "error")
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

  async function handleVerify(order: PaymentOrder) {
    setVerifyingOrderId(order.id)
    try {
      const result = await paymentApi.verifyOrder(order.out_trade_no)
      if (isPaidStatus(result.status)) {
        showToast("支付已确认", "success")
        await reloadAll({ silent: true })
      } else if (isPendingStatus(result.status)) {
        showToast("订单尚未支付完成", "info")
      } else if (result.status === "CANCELLED") {
        showToast("订单已取消", "warning")
        await reloadOrders(ordersPage)
      } else if (result.status === "EXPIRED") {
        showToast("订单已过期", "warning")
        await reloadOrders(ordersPage)
      } else {
        showToast(`订单状态:${formatOrderStatus(result.status)}`, "info")
        await reloadOrders(ordersPage)
      }
    } catch (err) {
      showToast(getErrorMessage(err), "error")
    } finally {
      setVerifyingOrderId(null)
    }
  }

  async function handleConfirmCancel() {
    if (!cancelTarget) {
      return
    }
    const target = cancelTarget
    setCancelingOrderId(target.id)
    try {
      const result = await paymentApi.cancelOrder(target.id)
      if (result.message === "already_paid") {
        showToast("订单已支付,正在到账", "success")
        await reloadAll({ silent: true })
      } else {
        showToast("订单已取消", "success")
        await reloadOrders(ordersPage)
      }
      setCancelTarget(null)
    } catch (err) {
      showToast(getErrorMessage(err), "error")
    } finally {
      setCancelingOrderId(null)
    }
  }

  async function handleRechargeSuccess() {
    await reloadAll({ silent: true, page: 1 })
  }

  if (loading) {
    return <LoadingState text="加载钱包..." />
  }

  if (error) {
    return (
      <div className="mx-auto flex max-w-5xl flex-col gap-4 px-8 py-8">
        <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-4">
          <div className="flex items-start gap-2 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-4"
            onClick={() => void reloadAll({ page: 1 })}
          >
            <RefreshCw className="h-4 w-4" />
            重试
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5 px-8 py-8">
      <section className="rounded-lg border bg-card">
        <div className="flex flex-wrap items-start justify-between gap-4 p-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Wallet className="h-4 w-4" />
              当前余额
            </div>
            <div className="mt-2 text-3xl font-semibold tracking-normal">
              {formatCurrency(profile?.balance ?? 0)}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              累计充值:{formatCurrency(profile?.total_recharged ?? 0)}
              <span className="mx-2">·</span>
              当前手续费率:{formatPercent(checkoutInfo?.recharge_fee_rate ?? alipayInfo?.fee_rate ?? 0)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              onClick={() => setRechargeOpen(true)}
              disabled={rechargeDisabled}
            >
              <CreditCard className="h-4 w-4" />
              充值
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void reloadAll({ silent: true })}
              disabled={refreshing}
            >
              {refreshing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              刷新
            </Button>
          </div>
        </div>
        {checkoutInfo?.help_text ? (
          <div className="border-t bg-muted/20 px-5 py-3 text-xs text-muted-foreground">
            {checkoutInfo.help_text}
          </div>
        ) : null}
      </section>

      <section className="rounded-lg border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b p-5">
          <div>
            <h3 className="text-base font-semibold">我的订单</h3>
            <p className="mt-1 text-xs text-muted-foreground">展示余额充值与会员订阅订单</p>
          </div>
          {refreshing ? (
            <div className="flex items-center text-xs text-muted-foreground">
              <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
              刷新中...
            </div>
          ) : null}
        </div>

        {orders.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">暂无订单</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="border-b bg-muted/30 text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">创建时间</th>
                  <th className="px-4 py-3 font-medium">金额</th>
                  <th className="px-4 py-3 font-medium">类型</th>
                  <th className="px-4 py-3 font-medium">支付方式</th>
                  <th className="px-4 py-3 font-medium">订单号</th>
                  <th className="px-4 py-3 font-medium">状态</th>
                  <th className="px-4 py-3 font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {orders.map((order) => (
                  <tr key={order.id} className="hover:bg-muted/20">
                    <td className="px-4 py-3 text-muted-foreground">{formatDateTime(order.created_at)}</td>
                    <td className="px-4 py-3 font-medium">{formatCurrency(order.amount)}</td>
                    <td className="px-4 py-3">{formatOrderType(order.order_type)}</td>
                    <td className="px-4 py-3">{formatPaymentType(order.payment_type)}</td>
                    <td className="px-4 py-3 font-mono text-xs">{order.out_trade_no}</td>
                    <td className="px-4 py-3">
                      <Badge variant={getOrderBadgeVariant(order.status)}>
                        {formatOrderStatus(order.status)}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      {isPendingStatus(order.status) ? (
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={verifyingOrderId === order.id}
                            onClick={() => void handleVerify(order)}
                          >
                            {verifyingOrderId === order.id ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <RefreshCw className="h-4 w-4" />
                            )}
                            验证
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={cancelingOrderId === order.id}
                            onClick={() => setCancelTarget(order)}
                          >
                            取消
                          </Button>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {ordersTotal > ORDERS_PAGE_SIZE ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3 text-sm">
            <span className="text-muted-foreground">共 {ordersTotal} 条</span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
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
                disabled={ordersPage >= pageCount || refreshing}
                onClick={() => void reloadOrders(ordersPage + 1)}
              >
                下一页
              </Button>
            </div>
          </div>
        ) : null}
      </section>

      <RechargeDialog
        open={rechargeOpen}
        onOpenChange={setRechargeOpen}
        onSuccess={handleRechargeSuccess}
      />

      <AlertDialog
        open={Boolean(cancelTarget)}
        onOpenChange={(open) => {
          if (!open && cancelingOrderId === null) {
            setCancelTarget(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确定取消订单?</AlertDialogTitle>
            <AlertDialogDescription>
              取消后该订单不能继续支付。如果已经完成付款,请先点击验证。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancelingOrderId !== null}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={cancelingOrderId !== null}
              onClick={() => void handleConfirmCancel()}
            >
              {cancelingOrderId !== null ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              确认取消
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
