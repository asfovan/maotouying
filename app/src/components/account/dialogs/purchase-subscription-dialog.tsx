import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Crown,
  ExternalLink,
  Loader2,
  RefreshCw,
  XCircle,
} from "lucide-react"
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
import { formatVipExpiresAt } from "@/components/account/format"
import {
  computeNewExpiresAt,
  describePlanCycle,
  formatPlanPrice,
} from "@/components/account/membership-utils"
import * as paymentApi from "@/lib/api/payment"
import {
  buildStripeConfirmationReturnUrl,
  buildStripeOrderRequest,
  isPaidStatus,
  isTerminalFailureStatus,
  validateStripePaymentAmount,
} from "@/lib/api/payment"
import {
  closeActiveStripePaymentWindow,
  getStripePaymentSessionSnapshot,
  reopenStripePaymentSession,
  startStripePaymentSession,
  subscribeStripePaymentSession,
} from "@/lib/stripe-payment-session"
import { useAuthStore } from "@/stores/auth-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import type {
  CreateOrderResponse,
  PaymentPlan,
  StripePaymentConfiguration,
} from "@/lib/api/payment"

type Stage = "select" | "creating" | "waiting" | "success" | "timeout"

interface PurchaseSubscriptionDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  plan: PaymentPlan | null
  currentExpiresAt: string | null
  onSuccess: () => string | null | undefined | Promise<string | null | undefined>
}

const ORDER_REFRESH_INTERVAL_MS = 3000
const COUNTDOWN_INTERVAL_MS = 1000
const SUCCESS_CLOSE_DELAY_MS = 1800
const PAYMENT_SUCCESS_TOAST_DURATION_MS = 8000

export function PurchaseSubscriptionDialog({
  open,
  onOpenChange,
  plan,
  currentExpiresAt,
  onSuccess,
}: PurchaseSubscriptionDialogProps) {
  const userId = useAuthStore((state) => state.user?.id ?? null)
  const userEmail = useAuthStore((state) => state.user?.email.trim() ?? "")
  const windowState = useSyncExternalStore(
    subscribeStripePaymentSession,
    getStripePaymentSessionSnapshot,
    getStripePaymentSessionSnapshot,
  )
  const [stage, setStage] = useState<Stage>("select")
  const [paymentConfig, setPaymentConfig] = useState<StripePaymentConfiguration | null>(null)
  const [configLoading, setConfigLoading] = useState(true)
  const [configError, setConfigError] = useState<string | null>(null)
  const [order, setOrder] = useState<CreateOrderResponse | null>(null)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [remainingMs, setRemainingMs] = useState(0)
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false)
  const [canceling, setCanceling] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const pollInflightRef = useRef(false)
  const wasOpenRef = useRef(false)
  const configRequestRef = useRef(0)
  const successTimerRef = useRef<number | null>(null)

  const amountError = plan ? validateStripePaymentAmount(plan.price, paymentConfig) : "请选择会员套餐"
  const canCreateOrder = stage === "select"
    && plan !== null
    && userId !== null
    && !configLoading
    && !amountError

  const loadConfig = useCallback(async () => {
    const requestId = configRequestRef.current + 1
    configRequestRef.current = requestId
    setConfigLoading(true)
    setConfigError(null)
    try {
      const next = await paymentApi.getStripePaymentConfiguration({ force: true })
      if (configRequestRef.current !== requestId) {
        return
      }
      setPaymentConfig(next)
      if (!next.available) {
        setConfigError(next.unavailableReason ?? "Stripe 支付暂不可用")
      }
    } catch (error) {
      if (configRequestRef.current !== requestId) {
        return
      }
      setPaymentConfig(null)
      setConfigError(error instanceof Error ? error.message : "支付配置加载失败")
    } finally {
      if (configRequestRef.current === requestId) {
        setConfigLoading(false)
      }
    }
  }, [])

  const refreshCurrentOrder = useCallback(async (manual = false) => {
    if (!order || pollInflightRef.current) {
      return
    }
    if (Date.now() >= new Date(order.expires_at).getTime()) {
      await closeActiveStripePaymentWindow({ clear: true })
      setStage("timeout")
      return
    }

    pollInflightRef.current = true
    try {
      const result = await paymentApi.getOrder(order.order_id)
      if (isPaidStatus(result.status)) {
        await closeActiveStripePaymentWindow({ clear: true })
        setStage("success")
      } else if (isTerminalFailureStatus(result.status)) {
        await closeActiveStripePaymentWindow({ clear: true })
        setStage("timeout")
      } else if (manual) {
        showToast("支付状态尚未更新，请完成支付后再刷新", "warning")
      }
    } catch (error) {
      if (manual) {
        showErrorToast(error)
      }
    } finally {
      pollInflightRef.current = false
    }
  }, [order])

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false
      configRequestRef.current += 1
      setConfigLoading(true)
      return
    }
    if (wasOpenRef.current) {
      return
    }
    wasOpenRef.current = true
    if (order && stage === "waiting") {
      return
    }
    setStage("select")
    setOrder(null)
    setSessionId(null)
    void loadConfig()
  }, [loadConfig, open, order, stage])

  useEffect(() => {
    if (!open || stage !== "waiting" || !order) {
      return
    }
    const expiresAt = new Date(order.expires_at).getTime()
    const updateRemaining = () => setRemainingMs(Math.max(0, expiresAt - Date.now()))
    updateRemaining()
    const countdown = window.setInterval(updateRemaining, COUNTDOWN_INTERVAL_MS)
    const polling = window.setInterval(() => void refreshCurrentOrder(), ORDER_REFRESH_INTERVAL_MS)
    return () => {
      window.clearInterval(countdown)
      window.clearInterval(polling)
    }
  }, [open, order, refreshCurrentOrder, stage])

  useEffect(() => {
    if (!open || stage !== "success") {
      return
    }
    successTimerRef.current = window.setTimeout(() => {
      void Promise.resolve(onSuccess())
        .then((expiresAt) => {
          const formatted = formatVipExpiresAt(expiresAt)
          showToast(
            formatted === "-" ? "会员支付成功，状态稍后刷新" : `会员支付成功，有效期至 ${formatted}`,
            "success",
            PAYMENT_SUCCESS_TOAST_DURATION_MS,
          )
        })
        .catch(showErrorToast)
        .finally(() => onOpenChange(false))
    }, SUCCESS_CLOSE_DELAY_MS)
    return () => {
      if (successTimerRef.current !== null) {
        window.clearTimeout(successTimerRef.current)
      }
    }
  }, [onOpenChange, onSuccess, open, stage])

  async function handleCreateOrder() {
    if (!plan || !paymentConfig || !userId) {
      showToast("支付配置尚未就绪", "error")
      return
    }
    const validation = validateStripePaymentAmount(plan.price, paymentConfig)
    if (validation) {
      showToast(validation, "error")
      return
    }

    setStage("creating")
    let created: CreateOrderResponse | null = null
    try {
      created = await paymentApi.createOrder(buildStripeOrderRequest({
        amount: plan.price,
        orderType: "subscription",
        planId: plan.id,
      }))
      setOrder(created)
      if (created.payment_type !== "stripe" || !created.client_secret) {
        throw new Error("Stripe 支付通道未返回支付密钥")
      }
      const session = await startStripePaymentSession({
        userId,
        orderId: created.order_id,
        outTradeNo: created.out_trade_no,
        publishableKey: paymentConfig.publishableKey,
        clientSecret: created.client_secret,
        amount: created.amount,
        payAmount: created.pay_amount,
        returnUrl: buildStripeConfirmationReturnUrl(created),
        customerEmail: userEmail,
      })
      setSessionId(session.sessionId)
      setStage("waiting")
    } catch (error) {
      showErrorToast(error)
      if (created) {
        setSessionId(null)
        setStage("waiting")
      } else {
        setStage("select")
      }
    }
  }

  async function handleCancelOrder() {
    if (!order) {
      return
    }
    setCanceling(true)
    try {
      const result = await paymentApi.cancelOrder(order.order_id)
      setCancelConfirmOpen(false)
      if (result.message === "already_paid") {
        await refreshCurrentOrder(true)
      } else {
        await closeActiveStripePaymentWindow({ clear: true })
        showToast("订单已取消", "success")
        setOrder(null)
        setSessionId(null)
        onOpenChange(false)
      }
    } catch (error) {
      showErrorToast(error)
    } finally {
      setCanceling(false)
    }
  }

  async function handleReopenWindow() {
    if (!sessionId) {
      return
    }
    try {
      await reopenStripePaymentSession(sessionId)
    } catch (error) {
      showErrorToast(error)
    }
  }

  function handleDialogOpenChange(nextOpen: boolean) {
    if (!nextOpen && (stage === "creating" || stage === "success")) {
      return
    }
    if (!nextOpen && stage === "waiting") {
      void closeActiveStripePaymentWindow()
    }
    onOpenChange(nextOpen)
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleDialogOpenChange}>
        <DialogContent
          size="md"
          className="h-[min(480px,calc(100dvh-2rem))] z-[90]"
          overlayClassName="z-[90]"
        >
          {stage === "select" && plan ? (
            <SelectStage
              plan={plan}
              currentExpiresAt={currentExpiresAt}
              configLoading={configLoading}
              configError={configError}
              amountError={amountError}
              canCreateOrder={canCreateOrder}
              onRetry={() => void loadConfig()}
              onClose={() => onOpenChange(false)}
              onCreate={() => void handleCreateOrder()}
            />
          ) : null}
          {stage === "creating" ? <CreatingStage /> : null}
          {stage === "waiting" && order ? (
            <WaitingStage
              order={order}
              remainingMs={remainingMs}
              refreshing={refreshing}
              windowStatus={windowState.sessionId === sessionId ? windowState.status : "closed"}
              windowError={windowState.sessionId === sessionId ? windowState.error : null}
              canReopen={sessionId !== null}
              onCancel={() => setCancelConfirmOpen(true)}
              onReopen={() => void handleReopenWindow()}
              onRefresh={async () => {
                setRefreshing(true)
                try {
                  await refreshCurrentOrder(true)
                } finally {
                  setRefreshing(false)
                }
              }}
            />
          ) : null}
          {stage === "success" ? (
            <ResultStage success title="支付已确认" description="正在刷新会员权益，请稍候。" />
          ) : null}
          {stage === "timeout" ? (
            <ResultStage
              title="订单已结束"
              description="订单已过期、取消或支付失败，可返回后重新创建。"
              action={<Button onClick={() => onOpenChange(false)}>关闭</Button>}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog open={cancelConfirmOpen} onOpenChange={canceling ? undefined : setCancelConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>取消当前订单？</AlertDialogTitle>
            <AlertDialogDescription>
              取消后不能继续支付；如果已经付款，请先返回并刷新状态。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={canceling}>返回</AlertDialogCancel>
            <AlertDialogAction disabled={canceling} onClick={() => void handleCancelOrder()}>
              {canceling ? <Loader2 className="size-4 animate-spin" /> : <XCircle className="size-4" />}
              确认取消
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function SelectStage({
  plan,
  currentExpiresAt,
  configLoading,
  configError,
  amountError,
  canCreateOrder,
  onRetry,
  onClose,
  onCreate,
}: {
  plan: PaymentPlan
  currentExpiresAt: string | null
  configLoading: boolean
  configError: string | null
  amountError: string | null
  canCreateOrder: boolean
  onRetry: () => void
  onClose: () => void
  onCreate: () => void
}) {
  const nextExpiresAt = computeNewExpiresAt(plan.validity_days, currentExpiresAt)
  return (
    <>
      <DialogHeader>
        <DialogTitle>Stripe 开通会员</DialogTitle>
        <DialogDescription>一次性购买，不会自动续费；付款后增加对应有效天数。</DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-4 px-0.5">
        <div className="rounded-xl border bg-muted/20 p-4">
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#F5EEDC] text-[#94651D] ring-1 ring-[#D9BE82]/60">
              <Crown className="size-5" />
            </div>
            <div>
              <div className="text-sm font-medium">{describePlanCycle(plan)}</div>
              <div className="mt-1 text-xs text-muted-foreground">{plan.name}</div>
            </div>
          </div>
        </div>
        <div className="grid gap-3 rounded-xl border bg-card p-4 text-sm sm:grid-cols-2">
          <InfoItem label="套餐价格" value={formatPlanPrice(plan.price)} />
          <InfoItem label="有效天数" value={`${plan.validity_days} 天`} />
          <InfoItem label="购买后到期日" value={formatVipExpiresAt(nextExpiresAt)} />
          <InfoItem label="支付方式" value="Stripe Payment Element" />
        </div>
        {configLoading ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />加载支付配置...
          </div>
        ) : configError || amountError ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>{configError ?? amountError}</span>
            </div>
            <Button type="button" variant="outline" size="sm" className="mt-3" onClick={onRetry}>
              <RefreshCw className="size-4" />重试
            </Button>
          </div>
        ) : null}
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>取消</Button>
        <Button type="button" disabled={!canCreateOrder} onClick={onCreate}>
          <CreditCard className="size-4" />打开安全支付窗口
        </Button>
      </DialogFooter>
    </>
  )
}

function CreatingStage() {
  return (
    <DialogBody className="flex min-h-64 flex-col items-center justify-center gap-3 text-center">
      <Loader2 className="size-8 animate-spin text-emphasis" />
      <div><DialogTitle>正在创建 Stripe 订单...</DialogTitle><DialogDescription className="mt-2">请稍候。</DialogDescription></div>
    </DialogBody>
  )
}

function WaitingStage({
  order,
  remainingMs,
  refreshing,
  windowStatus,
  windowError,
  canReopen,
  onCancel,
  onReopen,
  onRefresh,
}: {
  order: CreateOrderResponse
  remainingMs: number
  refreshing: boolean
  windowStatus: string
  windowError: string | null
  canReopen: boolean
  onCancel: () => void
  onReopen: () => void
  onRefresh: () => void
}) {
  const needsReopen = windowStatus === "closed" || windowStatus === "error"
  return (
    <>
      <DialogHeader>
        <DialogTitle>等待支付确认</DialogTitle>
        <DialogDescription>主窗口仅以蜂鸟订单查询结果作为最终支付凭据。</DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-4 px-0.5">
        <div className="grid gap-3 rounded-xl border bg-card p-4 text-sm sm:grid-cols-2">
          <InfoItem label="订单金额" value={formatPlanPrice(order.amount)} />
          <InfoItem label="实付金额" value={formatPlanPrice(order.pay_amount)} />
          <InfoItem label="订单号" value={order.out_trade_no} mono />
          <InfoItem label="剩余时间" value={formatRemaining(remainingMs)} />
        </div>
        <div className={needsReopen
          ? "rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-900"
          : "rounded-xl border border-[#DDE5DE] bg-[#F0F5F1] px-3 py-2.5 text-xs leading-5 text-[#41604C]"}
        >
          {needsReopen
            ? windowError ?? (canReopen
              ? "支付窗口已关闭，订单仍然保留，可重新打开后继续支付。"
              : "支付窗口未能建立，订单仍然保留；请刷新状态或取消订单。")
            : windowStatus === "submitted"
              ? "支付请求已提交，正在安全刷新到账状态。"
              : "安全支付窗口已打开，正在每 3 秒只读刷新订单状态。"}
        </div>
      </DialogBody>
      <DialogFooter className="sm:flex-wrap">
        <Button type="button" variant="outline" onClick={onCancel} disabled={refreshing}>取消订单</Button>
        {needsReopen && canReopen ? (
          <Button type="button" variant="outline" onClick={onReopen}>
            <ExternalLink className="size-4" />重新打开支付窗口
          </Button>
        ) : null}
        <Button type="button" onClick={onRefresh} disabled={refreshing}>
          {refreshing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
          {refreshing ? "刷新中..." : "刷新状态"}
        </Button>
      </DialogFooter>
    </>
  )
}

function ResultStage({
  success = false,
  title,
  description,
  action,
}: {
  success?: boolean
  title: string
  description: string
  action?: React.ReactNode
}) {
  return (
    <DialogBody className="flex min-h-64 flex-col items-center justify-center gap-4 text-center">
      <div className={success
        ? "flex size-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-700"
        : "flex size-16 items-center justify-center rounded-full bg-amber-100 text-amber-800"}
      >
        {success ? <CheckCircle2 className="size-10" /> : <AlertTriangle className="size-10" />}
      </div>
      <div><DialogTitle>{title}</DialogTitle><DialogDescription className="mt-2">{description}</DialogDescription></div>
      {action}
    </DialogBody>
  )
}

function InfoItem({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={mono ? "mt-1 truncate font-mono text-xs" : "mt-1 truncate font-medium"}>{value}</div>
    </div>
  )
}

function formatRemaining(value: number): string {
  const seconds = Math.max(0, Math.floor(value / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}
