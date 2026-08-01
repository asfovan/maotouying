import { useCallback, useEffect, useState } from "react"
import {
  CalendarDays,
  CheckCircle2,
  Crown,
  Loader2,
  RefreshCw,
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsContent, TabsIndicator, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { usePublicSettings } from "@/hooks/use-public-settings"
import * as paymentApi from "@/lib/api/payment"
import { isPaidStatus } from "@/lib/api/payment"
import { getErrorMessage } from "@/lib/api-client"
import { refreshMembershipEntitlement } from "@/lib/membership-entitlement"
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
  const [activeSection, setActiveSection] = useState<"plans" | "orders">("plans")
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
    const nextVipExpiresAt = await refreshMembershipEntitlement()
    void useAuthStore.getState().refreshProfile()
    await loadOrders()
    return nextVipExpiresAt
  }

  async function handleRetry() {
    void useAuthStore.getState().refreshUser()
    void useAuthStore.getState().refreshProfile()
    await Promise.all([loadPlans(), loadOrders()])
  }

  if (settingsBlocking) {
    return <LoadingState text="加载猫头鹰会员设置..." />
  }

  if (!membershipEnabled) {
    return <MembershipDisabledState />
  }

  return (
    <Tabs
      value={activeSection}
      onValueChange={(value) => {
        if (value === "plans" || value === "orders") {
          setActiveSection(value)
        }
      }}
      className="mx-auto w-full max-w-5xl gap-6 px-8 pb-10 pt-3"
    >
      <div className="flex min-w-0 items-center justify-between gap-3">
        <TabsList
          className="relative h-9 rounded-full bg-[#EFEEE9] p-1"
          aria-label="猫头鹰会员内容"
        >
          <TabsIndicator className="rounded-full bg-white shadow-[0_1px_3px_rgb(31_38_33_/_10%)]" />
          <TabsTrigger
            value="plans"
            className="z-10 h-7 flex-none rounded-full px-4 text-xs font-normal data-active:bg-transparent data-active:text-foreground data-active:shadow-none"
          >
            会员套餐
          </TabsTrigger>
          <TabsTrigger
            value="orders"
            className="z-10 h-7 flex-none rounded-full px-4 text-xs font-normal data-active:bg-transparent data-active:text-foreground data-active:shadow-none"
          >
            最近订单
          </TabsTrigger>
        </TabsList>

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          tooltip={activeSection === "plans" ? "刷新猫头鹰会员套餐" : "刷新最近订单"}
          className="shrink-0 text-[#969791] hover:bg-[#EFEEE9] hover:text-foreground"
          onClick={() => {
            if (activeSection === "plans") {
              void handleRetry()
            } else {
              void loadOrders()
            }
          }}
          disabled={activeSection === "plans" ? plansLoading : ordersLoading}
        >
          {(activeSection === "plans" ? plansLoading : ordersLoading) ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <RefreshCw className="size-4" />
          )}
        </Button>
      </div>

      <TabsContent value="plans" className="min-w-0">
        <MembershipStatusSection isVip={isVip} expiresAt={vipExpiresAt} />

        {plansError ? (
          <div className="pt-5">
            <div className="rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
              套餐刷新失败：{plansError}
            </div>
          </div>
        ) : null}

        {plansLoading && plans.length === 0 ? (
          <LoadingState text="加载猫头鹰会员套餐..." />
        ) : plans.length === 0 ? (
          <EmptyPlanState onRetry={() => void handleRetry()} />
        ) : (
          <PlanGrid
            currentExpiresAt={vipExpiresAt}
            isVip={isVip}
            plans={plans}
            onSelectPlan={handlePlanClick}
          />
        )}
      </TabsContent>

      <TabsContent value="orders" className="min-w-0">
        <RecentSubscriptionOrders orders={orders} loading={ordersLoading} />
      </TabsContent>

      <PurchaseSubscriptionDialog
        open={purchaseOpen}
        onOpenChange={setPurchaseOpen}
        plan={selectedPlan}
        onSuccess={handlePurchaseSuccess}
      />
    </Tabs>
  )
}

function MembershipStatusSection({
  isVip,
  expiresAt,
}: {
  isVip: boolean
  expiresAt: string | null
}) {
  const remainingDays = getRemainingDays(expiresAt)

  return (
    <section className="border-b border-[#E7E5DE] pb-[14px]">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium">猫头鹰会员状态</h3>
        <Badge
          variant={isVip ? undefined : "muted"}
          size="xs"
          className={isVip
            ? "shrink-0 border-[#79AA88] bg-[#EEF5F0] font-normal text-[#287D46]"
            : "shrink-0 font-normal"}
        >
          {isVip ? "已开通" : "未开通"}
        </Badge>
      </div>

      <div className="flex min-w-0 items-start gap-3">
        <div className={isVip
          ? "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#F5EEDC] text-[#94651D] ring-1 ring-[#D9BE82]/60"
          : "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#EFEEE9] text-muted-foreground"}
        >
          <Crown className="size-4" />
        </div>
        <div className="min-w-0">
          <div className="text-sm font-normal text-muted-foreground">
            {isVip
              ? `猫头鹰会员有效期至 ${formatVipExpiresAt(expiresAt)}`
              : "尚未开通猫头鹰会员"}
          </div>
          <p className="mt-1.5 text-xs leading-5 text-muted-foreground/70">
            {isVip
              ? remainingDays === null
                ? "续费后会按套餐有效期累加。"
                : `剩余 ${remainingDays} 天，续费后有效期继续累加。`
              : "开通后可使用猫头鹰全部 AI 能力。"}
          </p>
        </div>
      </div>
    </section>
  )
}

interface PlanGridProps {
  plans: PaymentPlan[]
  isVip: boolean
  currentExpiresAt: string | null
  onSelectPlan: (plan: PaymentPlan) => void
}

function PlanGrid({
  plans,
  isVip,
  currentExpiresAt,
  onSelectPlan,
}: PlanGridProps) {
  return (
    <section className="pt-6">
      <h3 className="text-sm font-medium">选择套餐</h3>
      <p className="mt-1.5 text-xs text-muted-foreground/70">
        {isVip
          ? "续费有效期会在当前到期日后继续累加，一次性购买，不会自动续费"
          : "选择适合的猫头鹰会员套餐，一次性购买，不会自动续费"}
      </p>

      <div className="mt-4 overflow-x-auto pb-1">
        <div className="grid min-w-[780px] grid-cols-3 gap-4">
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
    <article className="flex min-h-[280px] flex-col rounded-2xl border border-[#E7E5DE] bg-white p-5">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="text-sm font-medium">{describePlanCycle(plan)}</h4>
          <Badge
            size="xs"
            className="border-[#79AA88] bg-[#EEF5F0] font-normal text-[#287D46]"
          >
            {isVip ? "续费" : "猫头鹰会员"}
          </Badge>
        </div>
        <p className="mt-1 text-xs text-muted-foreground/70">{plan.name}</p>

        <div className="mt-5">
          <div className="text-[28px] font-medium tracking-tight">{formatPlanPrice(plan.price)}</div>
          {originalPrice ? (
            <div className="mt-0.5 text-[10px] text-muted-foreground/60 line-through">
              {formatPlanPrice(originalPrice)}
            </div>
          ) : null}
        </div>

        <div className="mt-5 space-y-2">
          {(features.length > 0 ? features.slice(0, 4) : ["使用猫头鹰全部 AI 能力"]).map((item) => (
            <div key={item} className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
              <CheckCircle2 className="mt-[3px] size-3.5 shrink-0 text-[#566B5F]" />
              <span>{item}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-auto pt-5">
        <Button
          type="button"
          size="sm"
          className="w-full bg-[#566B5F] text-xs font-normal text-white hover:bg-[#495C52]"
          onClick={onSelect}
        >
          {isVip ? "续费" : "开通"}
        </Button>
        <p className="mt-2 text-center text-[10px] text-muted-foreground/60">
          {isVip
            ? `续费后至 ${formatVipExpiresAt(nextExpiresAt)}`
            : `有效期 ${plan.validity_days} 天`}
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
    return <LoadingState text="加载最近订阅订单..." />
  }

  if (orders.length === 0) {
    return (
      <div className="border-b border-[#E7E5DE] py-14 text-center text-xs text-muted-foreground">
        暂无订阅订单
      </div>
    )
  }

  return (
    <section className="min-w-0">
      <p className="mb-5 text-xs text-muted-foreground/70">仅展示最近 5 条猫头鹰会员订阅订单</p>
      <div>
        <Table className="min-w-[520px]">
          <TableHeader className="text-xs text-muted-foreground">
            <TableRow className="border-[#E7E5DE] hover:bg-transparent">
              <TableHead className="h-auto px-0 pb-3 text-xs font-medium text-foreground">
                创建时间
              </TableHead>
              <TableHead className="h-auto px-4 pb-3 text-xs font-medium text-foreground">
                金额
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {orders.map((order) => (
              <TableRow key={order.id} className="border-[#E7E5DE] hover:bg-transparent">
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
                  {formatPlanPrice(order.amount)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  )
}

function MembershipDisabledState() {
  return (
    <div className="mx-auto w-full max-w-5xl px-8 pb-10">
      <section className="border-b border-[#E7E5DE] pb-[14px] pt-6">
        <h3 className="text-sm font-medium">猫头鹰会员状态</h3>
        <div className="mt-3 flex items-start gap-3">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#EFEEE9] text-muted-foreground">
            <Crown className="size-4" />
          </div>
          <div>
            <p className="text-sm font-normal text-muted-foreground">猫头鹰会员功能暂未开放</p>
            <p className="mt-1.5 text-xs text-muted-foreground/70">请联系管理员。</p>
          </div>
        </div>
      </section>
    </div>
  )
}

function EmptyPlanState({ onRetry }: { onRetry: () => void }) {
  return (
    <section className="border-b border-[#E7E5DE] py-10 text-center">
      <CalendarDays className="mx-auto size-7 text-muted-foreground" />
      <h3 className="mt-3 text-sm font-medium">暂无可购买的猫头鹰会员套餐</h3>
      <p className="mt-1.5 text-xs text-muted-foreground/70">请稍后再试。</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="mt-4 text-xs"
        onClick={onRetry}
      >
        <RefreshCw className="size-4" />
        重试
      </Button>
    </section>
  )
}
