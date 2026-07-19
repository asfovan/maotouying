import { useCallback, useEffect, useState } from "react"
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  CreditCard,
  Crown,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from "lucide-react"
import { PurchaseSubscriptionDialog } from "@/components/account/dialogs/purchase-subscription-dialog"
import {
  formatDateTime,
  formatOrderStatus,
  formatVipExpiresAt,
  getOrderBadgeVariant,
} from "@/components/account/format"
import {
  computeNewExpiresAt,
  describePlanCycle,
  formatPlanPrice,
  getPlanFeatureLines,
  getRemainingDays,
} from "@/components/account/membership-utils"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { LoadingState } from "@/components/ui/loading-state"
import { usePublicSettings } from "@/hooks/use-public-settings"
import * as paymentApi from "@/lib/api/payment"
import { getErrorMessage } from "@/lib/api-client"
import { useAuthStore, useIsVip, useVipExpiresAt } from "@/stores/auth-store"
import type { PaymentOrder, PaymentPlan } from "@/lib/api/payment"

const RECENT_ORDERS_PAGE_SIZE = 5

export function MembershipTab() {
  const { data: settings, isLoading: settingsLoading } = usePublicSettings()
  const isVip = useIsVip()
  const vipExpiresAt = useVipExpiresAt()
  const [plans, setPlans] = useState<PaymentPlan[]>([])
  const [plansLoading, setPlansLoading] = useState(false)
  const [plansError, setPlansError] = useState<string | null>(null)
  const [orders, setOrders] = useState<PaymentOrder[]>([])
  const [ordersLoading, setOrdersLoading] = useState(false)
  const [selectedPlan, setSelectedPlan] = useState<PaymentPlan | null>(null)
  const [purchaseOpen, setPurchaseOpen] = useState(false)

  const membershipEnabled = settings?.membership_enabled !== false
  const settingsBlocking = settingsLoading && !settings

  const loadPlans = useCallback(async () => {
    setPlansLoading(true)
    setPlansError(null)
    try {
      const nextPlans = await paymentApi.getPaymentPlans()
      setPlans(nextPlans)
    } catch (err) {
      setPlansError(getErrorMessage(err))
    } finally {
      setPlansLoading(false)
    }
  }, [])

  const loadOrders = useCallback(async () => {
    setOrdersLoading(true)
    try {
      const result = await paymentApi.listOrders({
        order_type: "subscription",
        page_size: RECENT_ORDERS_PAGE_SIZE,
      })
      setOrders(result.items)
    } catch (err) {
      if (import.meta.env.DEV) {
        console.warn("Failed to load subscription orders:", err)
      }
      setOrders([])
    } finally {
      setOrdersLoading(false)
    }
  }, [])

  useEffect(() => {
    if (settingsBlocking || !membershipEnabled) {
      return
    }

    void useAuthStore.getState().refreshUser()
    void useAuthStore.getState().refreshProfile()
    void loadPlans()
    void loadOrders()
  }, [loadOrders, loadPlans, membershipEnabled, settingsBlocking])

  function handlePlanClick(plan: PaymentPlan) {
    setSelectedPlan(plan)
    setPurchaseOpen(true)
  }

  async function handlePurchaseSuccess() {
    const user = await useAuthStore.getState().refreshUser()
    void useAuthStore.getState().refreshProfile()
    await loadOrders()
    return user?.subscription?.vip_expires_at
      ?? useAuthStore.getState().user?.subscription?.vip_expires_at
      ?? null
  }

  async function handleRetry() {
    void useAuthStore.getState().refreshUser()
    void useAuthStore.getState().refreshProfile()
    await loadPlans()
    await loadOrders()
  }

  if (settingsBlocking) {
    return <LoadingState text="加载会员设置..." />
  }

  if (!membershipEnabled) {
    return <MembershipDisabledState />
  }

  if (plansLoading && plans.length === 0) {
    return <LoadingState text="加载会员套餐..." />
  }

  if (plansError && plans.length === 0) {
    return <MembershipErrorState message={plansError} onRetry={() => void handleRetry()} />
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5 px-8 py-8">
      {isVip ? <VipActiveCard expiresAt={vipExpiresAt} /> : <MembershipIntroCard />}

      {plansError ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          套餐刷新失败:{plansError}
        </div>
      ) : null}

      {plans.length === 0 ? (
        <EmptyPlanState onRetry={() => void handleRetry()} />
      ) : (
        <PlanGrid
          currentExpiresAt={vipExpiresAt}
          isVip={isVip}
          plans={plans}
          refreshing={plansLoading}
          onSelectPlan={handlePlanClick}
        />
      )}

      <RecentSubscriptionOrders orders={orders} loading={ordersLoading} />

      <PurchaseSubscriptionDialog
        open={purchaseOpen}
        onOpenChange={setPurchaseOpen}
        plan={selectedPlan}
        currentExpiresAt={vipExpiresAt}
        onSuccess={handlePurchaseSuccess}
      />
    </div>
  )
}

function MembershipIntroCard() {
  return (
    <section className="rounded-lg border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-4 p-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Crown className="h-4 w-4 text-amber-600" />
            猫头鹰 VIP 律师会员
          </div>
          <h3 className="mt-2 text-xl font-semibold tracking-normal">开通后解锁官方工作流</h3>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            合同审查、证据册与时间线等 VIP 工作流将在当前账号下解锁。
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-sm text-muted-foreground">
          <ShieldCheck className="h-4 w-4 text-emphasis" />
          官方出品
        </div>
      </div>
    </section>
  )
}

function VipActiveCard({ expiresAt }: { expiresAt: string | null }) {
  const remainingDays = getRemainingDays(expiresAt)

  return (
    <section className="rounded-lg border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-4 p-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4" />
            VIP 已开通
          </div>
          <h3 className="mt-2 text-xl font-semibold tracking-normal">
            有效期至 {formatVipExpiresAt(expiresAt)}
          </h3>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            {remainingDays === null ? "续费后会按套餐有效期累加。" : `剩余 ${remainingDays} 天,续费后有效期继续累加。`}
          </p>
        </div>
        <div className="flex size-12 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
          <Crown className="h-6 w-6" />
        </div>
      </div>
    </section>
  )
}

interface PlanGridProps {
  plans: PaymentPlan[]
  isVip: boolean
  currentExpiresAt: string | null
  refreshing: boolean
  onSelectPlan: (plan: PaymentPlan) => void
}

function PlanGrid({
  plans,
  isVip,
  currentExpiresAt,
  refreshing,
  onSelectPlan,
}: PlanGridProps) {
  return (
    <section className="rounded-lg border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-5">
        <div>
          <h3 className="text-base font-semibold">会员套餐</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {isVip ? "选择套餐续费,有效期按当前到期日累加" : "选择套餐开通 VIP 律师会员"}
          </p>
        </div>
        {refreshing ? (
          <div className="flex items-center text-xs text-muted-foreground">
            <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
            刷新中...
          </div>
        ) : null}
      </div>
      <div className="grid gap-4 p-5 md:grid-cols-3">
        {plans.map((plan) => (
          <PlanCard
            key={plan.id}
            currentExpiresAt={currentExpiresAt}
            isVip={isVip}
            plan={plan}
            onSelect={() => onSelectPlan(plan)}
          />
        ))}
      </div>
    </section>
  )
}

interface PlanCardProps {
  plan: PaymentPlan
  isVip: boolean
  currentExpiresAt: string | null
  onSelect: () => void
}

function PlanCard({ plan, isVip, currentExpiresAt, onSelect }: PlanCardProps) {
  const features = getPlanFeatureLines(plan)
  const nextExpiresAt = computeNewExpiresAt(plan.validity_days, currentExpiresAt)
  const originalPrice = plan.original_price && plan.original_price > plan.price
    ? plan.original_price
    : null

  return (
    <article className="flex min-h-[300px] flex-col rounded-lg border bg-background p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">{describePlanCycle(plan)}</div>
          <div className="mt-1 text-xs text-muted-foreground">{plan.name}</div>
        </div>
        <Badge variant={isVip ? "success" : "primary"} size="xs">
          {isVip ? "续费" : "VIP"}
        </Badge>
      </div>

      <div className="mt-5">
        <div className="text-3xl font-semibold tracking-normal">{formatPlanPrice(plan.price)}</div>
        {originalPrice ? (
          <div className="mt-1 text-xs text-muted-foreground line-through">
            {formatPlanPrice(originalPrice)}
          </div>
        ) : null}
      </div>

      <div className="mt-4 flex-1 space-y-2">
        {features.length > 0 ? (
          features.slice(0, 4).map((item) => (
            <div key={item} className="flex gap-2 text-sm leading-6 text-muted-foreground">
              <CheckCircle2 className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-600" />
              <span>{item}</span>
            </div>
          ))
        ) : (
          <div className="flex gap-2 text-sm leading-6 text-muted-foreground">
            <CheckCircle2 className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <span>解锁 VIP 官方工作流</span>
          </div>
        )}
      </div>

      <div className="mt-5 space-y-2">
        <Button type="button" className="w-full" onClick={onSelect}>
          <CreditCard className="h-4 w-4" />
          {isVip ? "续费" : "开通"}
        </Button>
        <p className="text-center text-xs text-muted-foreground">
          {isVip
            ? `续费后到期日:${formatVipExpiresAt(nextExpiresAt)}`
            : `开通后享 ${plan.validity_days} 天`}
        </p>
      </div>
    </article>
  )
}

function RecentSubscriptionOrders({
  orders,
  loading,
}: {
  orders: PaymentOrder[]
  loading: boolean
}) {
  if (loading && orders.length === 0) {
    return (
      <section className="rounded-lg border bg-card p-5">
        <div className="flex items-center text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          加载最近订阅订单...
        </div>
      </section>
    )
  }

  if (orders.length === 0) {
    return null
  }

  return (
    <section className="rounded-lg border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-5">
        <div>
          <h3 className="text-base font-semibold">最近订阅订单</h3>
          <p className="mt-1 text-xs text-muted-foreground">仅展示最近 5 条会员订阅订单</p>
        </div>
        {loading ? (
          <div className="flex items-center text-xs text-muted-foreground">
            <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
            刷新中...
          </div>
        ) : null}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead className="border-b bg-muted/30 text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-medium">创建时间</th>
              <th className="px-4 py-3 font-medium">金额</th>
              <th className="px-4 py-3 font-medium">状态</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {orders.map((order) => (
              <tr key={order.id} className="hover:bg-surface-hover">
                <td className="px-4 py-3 text-muted-foreground">{formatDateTime(order.created_at)}</td>
                <td className="px-4 py-3 font-medium">{formatPlanPrice(order.amount)}</td>
                <td className="px-4 py-3">
                  <Badge variant={getOrderBadgeVariant(order.status)}>
                    {formatOrderStatus(order.status)}
                  </Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function MembershipDisabledState() {
  return (
    <div className="mx-auto max-w-5xl px-8 py-8">
      <div className="rounded-lg border bg-muted/20 p-6">
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <Crown className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold">会员功能暂未开放</h3>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">请联系管理员。</p>
          </div>
        </div>
      </div>
    </div>
  )
}

function MembershipErrorState({
  message,
  onRetry,
}: {
  message: string
  onRetry: () => void
}) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 px-8 py-8">
      <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-4">
        <div className="flex items-start gap-2 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{message}</span>
        </div>
        <Button type="button" variant="outline" size="sm" className="mt-4" onClick={onRetry}>
          <RefreshCw className="h-4 w-4" />
          重试
        </Button>
      </div>
    </div>
  )
}

function EmptyPlanState({ onRetry }: { onRetry: () => void }) {
  return (
    <section className="rounded-lg border bg-card p-8 text-center">
      <CalendarDays className="mx-auto h-8 w-8 text-muted-foreground" />
      <h3 className="mt-3 text-base font-semibold">暂无可购买的会员套餐</h3>
      <p className="mt-2 text-sm text-muted-foreground">请稍后再试。</p>
      <Button type="button" variant="outline" size="sm" className="mt-4" onClick={onRetry}>
        <RefreshCw className="h-4 w-4" />
        重试
      </Button>
    </section>
  )
}
